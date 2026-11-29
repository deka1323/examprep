"""Imports collections queued in the admin's Reference library (reference_collections).

A collection is a paper or page at a URL, or text staff pasted (a teacher's set, a practice
sheet). Claude counts its questions, then transcribes them in batches exactly as written, in
each language as written and never translated, and classifies each one (topic, format,
difficulty, the question's pattern). The questions are stored as reference material for the
question writer: they are never served to students, so they skip the checks drafts go through.
"""

import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any, Literal

import psycopg
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from . import db
from .config import Settings
from .contract import content_hash
from .embeddings import Embedder, question_text_of
from .fetch import Fetcher, FetchError
from .generation import BudgetExceeded, Spend
from .html import parse_html
from .llm import LLM, Document
from .papers import batch_documents, page_count
from .prompts import REFERENCE_OUTLINE_SYSTEM, REFERENCE_SYSTEM, reference_user_prompt
from .storage import Storage, document_key

log = logging.getLogger(__name__)
BATCH = 25
#: Pasted text and readable page text beyond this are cut (about 150 printed pages).
MAX_TEXT_CHARS = 400_000

Format = Literal["SINGLE_CHOICE", "STATEMENT_BASED", "ASSERTION_REASON", "MATCH_THE_FOLLOWING"]


class SourceOutline(BaseModel):
    total_questions: int
    languages: list[str]
    #: For a PDF, the page each question starts on, in order; lets each batch read only its pages.
    question_pages: list[int] | None = None


class ReferenceItem(BaseModel):
    number: int
    stem_en: str | None
    options_en: list[str] | None
    stem_as: str | None
    options_as: list[str] | None
    correct_option: int | None
    format: Format
    topic_path: str | None
    difficulty: Literal["EASY", "MEDIUM", "HARD"] | None
    pattern: str | None
    needs_figure: bool


class ReferenceBatch(BaseModel):
    questions: list[ReferenceItem]


@dataclass
class ReferenceStats:
    collections: dict[str, dict[str, Any]] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {"collections": self.collections}


def _clean(stem: str | None, options: list[str] | None) -> tuple[str, list[str]] | None:
    if not stem or not stem.strip() or not options:
        return None
    cleaned = [option.strip() for option in options]
    if len(cleaned) < 2 or any(not option for option in cleaned):
        return None
    return stem.strip(), cleaned


def to_row(
    item: ReferenceItem, collection: db.ReferenceCollection, known_paths: set[str]
) -> dict[str, Any] | None:
    """The row to store, or None when the transcription is unusable."""
    en = _clean(item.stem_en, item.options_en)
    as_ = _clean(item.stem_as, item.options_as)
    if en is None and as_ is None:
        return None
    if en and as_ and len(en[1]) != len(as_[1]):
        return None
    count = len((en or as_)[1])  # type: ignore[index]
    primary = en or as_
    assert primary is not None
    correct = item.correct_option
    return {
        "collection_id": collection.id,
        "exam_paper_id": collection.exam_paper_id,
        "year": collection.year,
        "topic_path": item.topic_path if item.topic_path in known_paths else None,
        "format": item.format,
        "difficulty": item.difficulty,
        "number": item.number,
        "stem_en": en[0] if en else None,
        "options_en": Jsonb(en[1]) if en else None,
        "stem_as": as_[0] if as_ else None,
        "options_as": Jsonb(as_[1]) if as_ else None,
        "correct_option": correct if correct is not None and 0 <= correct < count else None,
        "pattern": item.pattern.strip()[:120] if item.pattern and item.pattern.strip() else None,
        "content_hash": content_hash(
            {"translations": {"en": {"stem": primary[0], "options": primary[1]}}}
        ),
    }


def _fetch(
    fetcher: Fetcher,
    storage: Storage,
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    url: str,
) -> tuple[Document, str]:
    """A PDF as itself, a web page as its readable text; both stored like other documents."""
    fetched = fetcher.fetch(url)
    if fetched.kind == "PDF":
        document = Document("pdf", fetched.body)
        title = None
    elif fetched.kind == "HTML":
        page = parse_html(fetched.body, fetched.url)
        if not page.text.strip():
            raise FetchError(f"{url} has no readable text (it may need a browser)")
        document = Document("text", page.text[:MAX_TEXT_CHARS], page.title or None)
        title = page.title or None
    else:
        raise FetchError(f"{url} is neither a PDF nor a web page")
    key = document_key(fetched.body, fetched.kind)
    storage.put(key, fetched.body, fetched.content_type or "application/octet-stream")
    document_id = db.insert_unlinked_document(
        conn,
        run_id=run_id,
        url=fetched.url,
        kind=fetched.kind,
        content_hash=hashlib.sha256(fetched.body).hexdigest(),
        storage_key=key,
        title=title,
        job="reference-import",
    )
    return document, document_id


def embed_references(
    conn: psycopg.Connection[dict[str, Any]],
    embedder: Embedder | None,
    added: list[tuple[str, dict[str, Any]]],
) -> None:
    """Embeds what was just added. A failure is logged, not fatal: embed-questions catches up."""
    if embedder is None or not added:
        return
    texts = [
        question_text_of(
            row["stem_en"] or row["stem_as"], (row["options_en"] or row["options_as"]).obj
        )
        for _, row in added
    ]
    try:
        vectors = embedder.embed(texts)
    except Exception:
        log.exception(
            "embedding %d reference questions failed; embed-questions will retry", len(added)
        )
        return
    for (reference_id, _), vector in zip(added, vectors, strict=True):
        db.save_reference_embedding(conn, reference_id, embedder.model, vector)


def _bump(summary: dict[str, Any], reason: str) -> None:
    summary["skipped"][reason] = summary["skipped"].get(reason, 0) + 1


def import_references(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    fetcher: Fetcher,
    storage: Storage,
    settings: Settings,
    *,
    run_id: str,
    spend: Spend,
    embedder: Embedder | None,
    limit: int = 3,
) -> ReferenceStats:
    stats = ReferenceStats()
    topics = db.all_topics(conn)
    known_paths = {topic["path"] for topic in topics}
    for collection in db.pending_reference_collections(conn, limit):
        db.set_reference_status(conn, collection.id, "PROCESSING")
        summary: dict[str, Any] = {"found": 0, "added": 0, "skipped": {}}
        try:
            document_id: str | None = None
            if collection.url:
                source, document_id = _fetch(fetcher, storage, conn, run_id, collection.url)
            else:
                source = Document("text", (collection.text or "")[:MAX_TEXT_CHARS], collection.name)
            documents = [source]
            if collection.answer_key_url:
                key, _ = _fetch(fetcher, storage, conn, run_id, collection.answer_key_url)
                documents.append(key)
            conn.commit()

            spend.ensure_room()
            outline = llm.parse(
                purpose="reference_outline",
                system=REFERENCE_OUTLINE_SYSTEM,
                user="Count the questions.",
                output_type=SourceOutline,
                effort="low",
                document=documents,
            ).output
            summary["found"] = outline.total_questions
            pages = page_count(source)
            for first in range(1, outline.total_questions + 1, BATCH):
                last = min(first + BATCH - 1, outline.total_questions)
                batch_docs, page_note = batch_documents(
                    source, documents[1:], outline.question_pages, pages, first, last
                )
                spend.ensure_room()
                batch = llm.parse(
                    purpose="reference_transcribe",
                    system=REFERENCE_SYSTEM,
                    user=page_note
                    + ("\n\n" if page_note else "")
                    + reference_user_prompt(
                        first,
                        last,
                        topics,
                        kind=collection.kind,
                        paper=collection.paper_name,
                        year=collection.year,
                        has_key=bool(collection.answer_key_url),
                    ),
                    output_type=ReferenceBatch,
                    effort=settings.check_effort,
                    document=batch_docs,
                ).output
                added: list[tuple[str, dict[str, Any]]] = []
                for item in batch.questions:
                    if item.needs_figure:
                        _bump(summary, "needs_figure")
                        continue
                    row = to_row(item, collection, known_paths)
                    if row is None:
                        _bump(summary, "unusable")
                        continue
                    if row["topic_path"] is None:
                        summary["unclassified"] = summary.get("unclassified", 0) + 1
                    reference_id = db.insert_reference_question(conn, row)
                    if reference_id is None:
                        _bump(summary, "already_in_library")
                        continue
                    added.append((reference_id, row))
                embed_references(conn, embedder, added)
                summary["added"] += len(added)
                conn.commit()
            db.set_reference_status(
                conn,
                collection.id,
                "DONE",
                found=summary["found"],
                added=summary["added"],
                document_id=document_id,
            )
        except BudgetExceeded:
            # Out of budget for this run: what was added stays, and the next run starts the
            # collection again (questions already in the library are skipped).
            conn.rollback()
            db.set_reference_status(conn, collection.id, "PENDING")
            raise
        except FetchError as error:
            conn.rollback()
            db.set_reference_status(conn, collection.id, "FAILED", error=str(error)[:1000])
            summary["error"] = str(error)
        except Exception as error:
            conn.rollback()
            db.set_reference_status(
                conn, collection.id, "FAILED", error=f"{type(error).__name__}: {error}"[:1000]
            )
            raise
        stats.collections[collection.id] = summary
    return stats
