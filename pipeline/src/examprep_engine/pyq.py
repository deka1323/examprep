"""Imports official previous-year papers queued in the admin (pyq_imports).

For each pending import: fetch the paper PDF (and the official answer key when given) through
the safe fetcher, have Claude outline the paper and then transcribe it in batches, and run every
question through the same checks as generated ones (contract, duplicates, an independent solve).
Questions become drafts marked PYQ <year>; nothing is published without a reviewer.
"""

import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any, Literal

import psycopg
from pydantic import BaseModel

from . import db
from .config import Settings
from .embeddings import Embedder
from .fetch import Fetcher, FetchError
from .generation import (
    Candidate,
    Check,
    GenerationStats,
    Spend,
    _blind_solve,
    _gate_checks,
    _write_draft,
    similarity_checks,
)
from .llm import LLM, Document
from .papers import batch_documents, page_count
from .prompts import PYQ_OUTLINE_SYSTEM, PYQ_SYSTEM, pyq_user_prompt
from .storage import Storage, document_key

log = logging.getLogger(__name__)
BATCH = 25


class PaperOutline(BaseModel):
    total_questions: int
    languages: list[str]
    #: The page each question starts on, in order; lets each batch read only its pages.
    question_pages: list[int] | None = None


class PyqQuestion(BaseModel):
    number: int
    stem_en: str
    options_en: list[str]
    english_translated: bool
    stem_as: str | None
    options_as: list[str] | None
    correct_option: int
    key_source: Literal["answer_key", "model"]
    explanation_en: str | None
    topic_path: str
    difficulty: Literal["EASY", "MEDIUM", "HARD"]
    needs_figure: bool


class PyqBatch(BaseModel):
    questions: list[PyqQuestion]


@dataclass
class PyqStats:
    imports: dict[str, dict[str, Any]] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {"imports": self.imports}


def _fetch_pdf(
    fetcher: Fetcher,
    storage: Storage,
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    url: str,
) -> tuple[Document, str]:
    fetched = fetcher.fetch(url)
    if fetched.kind != "PDF":
        raise FetchError(f"{url} is not a PDF")
    key = document_key(fetched.body, "PDF")
    storage.put(key, fetched.body, "application/pdf")
    document_id = db.insert_unlinked_document(
        conn,
        run_id=run_id,
        url=fetched.url,
        kind="PDF",
        content_hash=hashlib.sha256(fetched.body).hexdigest(),
        storage_key=key,
        title=None,
    )
    return Document("pdf", fetched.body), document_id


def to_payload(q: PyqQuestion, paper_id: str, year: int) -> dict[str, Any]:
    en: dict[str, Any] = {"stem": q.stem_en.strip(), "options": [o.strip() for o in q.options_en]}
    if q.explanation_en and q.explanation_en.strip():
        en["explanation"] = q.explanation_en.strip()
    translations: dict[str, Any] = {"en": en}
    if q.stem_as and q.options_as:
        translations["as"] = {
            "stem": q.stem_as.strip(),
            "options": [o.strip() for o in q.options_as],
        }
    return {
        "format": "SINGLE_CHOICE",
        "difficulty": q.difficulty,
        "topicPaths": [q.topic_path],
        "correctOption": q.correct_option,
        "translations": translations,
        "isCurrentAffairs": False,
        "origin": "PYQ_OFFICIAL",
        "pyq": {"examPaperId": paper_id, "year": year},
    }


def import_pyqs(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    fetcher: Fetcher,
    storage: Storage,
    settings: Settings,
    *,
    run_id: str,
    spend: Spend,
    embedder: Embedder | None,
    limit: int = 2,
) -> PyqStats:
    stats = PyqStats()
    topics = db.all_topics(conn)
    known_paths = {topic["path"] for topic in topics}
    for item in db.pending_pyq_imports(conn, limit):
        db.set_pyq_status(conn, item.id, "PROCESSING")
        summary: dict[str, Any] = {"found": 0, "drafts": 0, "skipped": {}}
        try:
            paper, document_id = _fetch_pdf(fetcher, storage, conn, run_id, item.paper_url)
            documents = [paper]
            if item.answer_key_url:
                documents.append(_fetch_pdf(fetcher, storage, conn, run_id, item.answer_key_url)[0])
            conn.commit()

            spend.ensure_room()
            outline = llm.parse(
                purpose="pyq_outline",
                system=PYQ_OUTLINE_SYSTEM,
                user="Outline this paper.",
                output_type=PaperOutline,
                effort="low",
                document=documents,
            ).output
            summary["found"] = outline.total_questions
            pages = page_count(paper)
            generation_stats = GenerationStats()
            for first in range(1, outline.total_questions + 1, BATCH):
                last = min(first + BATCH - 1, outline.total_questions)
                batch_docs, page_note = batch_documents(
                    paper, documents[1:], outline.question_pages, pages, first, last
                )
                spend.ensure_room()
                batch = llm.parse(
                    purpose="pyq_transcribe",
                    system=PYQ_SYSTEM,
                    user=" ".join(
                        filter(
                            None,
                            [
                                pyq_user_prompt(first, last, topics, bool(item.answer_key_url)),
                                page_note,
                            ],
                        )
                    ),
                    output_type=PyqBatch,
                    effort=settings.check_effort,
                    document=batch_docs,
                ).output
                candidates: list[Candidate] = []
                for q in batch.questions:
                    if q.needs_figure:
                        summary["skipped"]["needs_figure"] = (
                            summary["skipped"].get("needs_figure", 0) + 1
                        )
                        continue
                    if q.topic_path not in known_paths:
                        summary["skipped"]["unknown_topic"] = (
                            summary["skipped"].get("unknown_topic", 0) + 1
                        )
                        continue
                    candidate = Candidate(to_payload(q, item.exam_paper_id, item.year), None)
                    candidate.checks["key"] = (
                        Check(True, "official answer key")
                        if q.key_source == "answer_key"
                        else Check(False, "no official key: the key was worked out by the model")
                    )
                    candidates.append(candidate)
                _gate_checks(conn, candidates, settings, fact_grounded=False, fact_ids=set())
                similarity_checks(conn, embedder, settings, candidates, gate=False)
                solvable = [c for c in candidates if not c.gate_failures]
                if solvable:
                    spend.ensure_room()
                    _blind_solve(llm, settings, solvable)
                for candidate in candidates:
                    _write_draft(conn, run_id, candidate, generation_stats)
                conn.commit()
            summary["drafts"] = generation_stats.needs_review + generation_stats.rejected_auto
            summary["needsReview"] = generation_stats.needs_review
            db.set_pyq_status(
                conn,
                item.id,
                "DONE",
                found=summary["found"],
                drafts=summary["drafts"],
                document_id=document_id,
            )
        except FetchError as error:
            conn.rollback()
            db.set_pyq_status(conn, item.id, "FAILED", error=str(error)[:1000])
            summary["error"] = str(error)
        except Exception as error:
            conn.rollback()
            db.set_pyq_status(
                conn, item.id, "FAILED", error=f"{type(error).__name__}: {error}"[:1000]
            )
            raise
        stats.imports[item.id] = summary
    return stats
