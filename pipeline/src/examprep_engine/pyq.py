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
    BudgetExceeded,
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
from .reference import Format, ReferenceItem, embed_references, to_row
from .storage import Storage, document_key

log = logging.getLogger(__name__)
#: Questions transcribed per request. A bilingual batch of 25 (English and Assamese, with keys and
#: explanations) ran past the 16k-token output limit and was cut off; 15 leaves ample room.
BATCH = 15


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
    format: Format = "SINGLE_CHOICE"
    #: The question's frame in a few English words, for the reference library.
    pattern: str | None = None
    #: GK only: the keyed answer as one self-contained sentence, for the fact base.
    fact_en: str | None = None
    #: The fact can go out of date (office holders, figures, "current"…).
    fact_can_change: bool = False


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
        "format": q.format,
        "difficulty": q.difficulty,
        "topicPaths": [q.topic_path],
        "correctOption": q.correct_option,
        "translations": translations,
        "isCurrentAffairs": False,
        "origin": "PYQ_OFFICIAL",
        "pyq": {"examPaperId": paper_id, "year": year},
    }


def as_reference(q: PyqQuestion) -> ReferenceItem:
    """The question as printed, for the reference library: a translation the model added is left
    out, and the answer kept only when it came from the official key."""
    return ReferenceItem(
        number=q.number,
        stem_en=None if q.english_translated else q.stem_en,
        options_en=None if q.english_translated else q.options_en,
        stem_as=q.stem_as,
        options_as=q.options_as,
        correct_option=q.correct_option if q.key_source == "answer_key" else None,
        format=q.format,
        topic_path=q.topic_path,
        difficulty=q.difficulty,
        pattern=q.pattern,
        needs_figure=q.needs_figure,
    )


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
    gk_topics = db.gk_topic_ids(conn)
    for item in db.pending_pyq_imports(conn, limit):
        db.set_pyq_status(conn, item.id, "PROCESSING")
        summary: dict[str, Any] = {
            "found": 0,
            "drafts": 0,
            "skipped": {},
            "referenceAdded": 0,
            "factsAdded": 0,
        }
        # One read fills both: the paper's reference collection is written as the import goes.
        collection = db.reference_collection_for_paper(
            conn,
            url=item.paper_url,
            exam_paper_id=item.exam_paper_id,
            year=item.year,
            answer_key_url=item.answer_key_url,
        )
        db.set_reference_status(conn, collection.id, "PROCESSING")
        try:
            paper, document_id = _fetch_pdf(fetcher, storage, conn, run_id, item.paper_url)
            db.save_document_file(conn, document_id, paper.data)
            documents = [paper]
            key_document_id: str | None = None
            if item.answer_key_url:
                key, key_document_id = _fetch_pdf(
                    fetcher, storage, conn, run_id, item.answer_key_url
                )
                documents.append(key)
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
            # A run that stopped at its budget left the earlier questions drafted already.
            start = item.resume_from or 1
            earlier_drafts = (item.drafts_created or 0) if item.resume_from else 0
            if item.resume_from:
                summary["resumedFrom"] = start
            for first in range(start, outline.total_questions + 1, BATCH):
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
                summary["referenceAdded"] += _add_references(
                    conn, embedder, collection, batch.questions, known_paths
                )
                if item.answer_key_url and key_document_id:
                    summary["factsAdded"] += add_key_facts(
                        conn, batch.questions, gk_topics, item.answer_key_url, key_document_id
                    )
                db.set_pyq_progress(
                    conn,
                    item.id,
                    next_question=last + 1,
                    found=outline.total_questions,
                    drafts=earlier_drafts
                    + generation_stats.needs_review
                    + generation_stats.rejected_auto,
                )
                conn.commit()
            summary["drafts"] = (
                earlier_drafts + generation_stats.needs_review + generation_stats.rejected_auto
            )
            summary["needsReview"] = generation_stats.needs_review
            db.set_pyq_status(
                conn,
                item.id,
                "DONE",
                found=summary["found"],
                drafts=summary["drafts"],
                document_id=document_id,
            )
            db.set_reference_status(
                conn,
                collection.id,
                "DONE",
                found=summary["found"],
                added=db.reference_question_count(conn, collection.id),
                document_id=document_id,
            )
        except BudgetExceeded:
            # Out of budget mid-paper: the batches already saved stay, with resume_from pointing
            # past them, and the next run carries on from there.
            conn.rollback()
            db.set_pyq_status(conn, item.id, "PENDING")
            db.set_reference_status(conn, collection.id, "PENDING")
            raise
        except FetchError as error:
            conn.rollback()
            db.set_pyq_status(conn, item.id, "FAILED", error=str(error)[:1000])
            # The reference job may still read the paper on its own.
            db.set_reference_status(conn, collection.id, "PENDING")
            summary["error"] = str(error)
        except Exception as error:
            conn.rollback()
            db.set_pyq_status(
                conn, item.id, "FAILED", error=f"{type(error).__name__}: {error}"[:1000]
            )
            db.set_reference_status(conn, collection.id, "PENDING")
            raise
        stats.imports[item.id] = summary
    return stats


def _add_references(
    conn: psycopg.Connection[dict[str, Any]],
    embedder: Embedder | None,
    collection: db.ReferenceCollection,
    questions: list[PyqQuestion],
    known_paths: set[str],
) -> int:
    """Writes a batch's questions, as printed, into the paper's reference collection (in the
    batch's transaction). Returns how many were new to the library."""
    added: list[tuple[str, dict[str, Any]]] = []
    for q in questions:
        if q.needs_figure:
            continue
        row = to_row(as_reference(q), collection, known_paths)
        if row is None:
            continue
        reference_id = db.insert_reference_question(conn, row)
        if reference_id is not None:
            added.append((reference_id, row))
    embed_references(conn, embedder, added)
    return len(added)


def add_key_facts(
    conn: psycopg.Connection[dict[str, Any]],
    questions: list[PyqQuestion],
    gk_topics: dict[str, str],
    key_url: str,
    key_document_id: str,
) -> int:
    """GK answers confirmed by the official answer key go into the fact base already verified
    (the board's key is the source), so the engine can write new GK questions from them.
    Facts that can go out of date, answers the model worked out, and figure questions are left
    out. Returns how many facts were added."""
    added = 0
    seen: dict[str, set[str]] = {}
    for q in questions:
        topic_id = gk_topics.get(q.topic_path)
        statement = " ".join((q.fact_en or "").split())
        if (
            topic_id is None
            or not statement
            or q.key_source != "answer_key"
            or q.fact_can_change
            or q.needs_figure
            or not 20 <= len(statement) <= 600
        ):
            continue
        known = seen.setdefault(topic_id, db.existing_fact_statements(conn, topic_id))
        normalised = " ".join(statement.lower().split())
        if normalised in known:
            continue
        db.insert_fact(
            conn,
            topic_id=topic_id,
            statement=statement,
            source_url=key_url,
            source_document_id=key_document_id,
            recheck_months=None,
            verified=True,
        )
        known.add(normalised)
        added += 1
    return added
