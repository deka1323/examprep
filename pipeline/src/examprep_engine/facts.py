"""Builds the fact base from trusted documents (textbooks, government press releases, news).

Extracted facts are stored UNVERIFIED. Questions are generated only from facts a reviewer has
verified in the admin panel, so nothing the model misread reaches students."""

from dataclasses import dataclass, field
from typing import Any

import psycopg
from pydantic import BaseModel

from . import db
from .config import Settings
from .html import parse_html
from .llm import LLM, Document
from .papers import page_count, subset
from .prompts import FACT_SYSTEM, fact_user_prompt
from .storage import Storage

FACT_SOURCE_KINDS = ["TEXTBOOK", "GOVERNMENT_PRESS", "NEWS"]
MAX_TEXT_CHARS = 150_000
#: Long PDFs (textbooks) are read this many pages at a time.
PDF_CHUNK_PAGES = 30


class ExtractedFact(BaseModel):
    statement: str
    topic_path: str
    recheck_after_months: int | None


class FactExtraction(BaseModel):
    facts: list[ExtractedFact]


@dataclass
class FactStats:
    documents_read: int = 0
    facts_added: int = 0
    skipped: dict[str, int] = field(default_factory=dict)

    def skip(self, reason: str, count: int = 1) -> None:
        self.skipped[reason] = self.skipped.get(reason, 0) + count

    def as_json(self) -> dict[str, Any]:
        return {
            "documentsRead": self.documents_read,
            "factsAdded": self.facts_added,
            "skipped": self.skipped,
        }


def _normalise(statement: str) -> str:
    return " ".join(statement.lower().split())


def extract_facts(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    storage: Storage,
    settings: Settings,
    *,
    limit: int,
) -> FactStats:
    stats = FactStats()
    topics = db.fact_topics(conn)
    if not topics:
        return stats
    topic_ids = {topic["path"]: topic["id"] for topic in topics}

    for doc in db.pending_documents(conn, FACT_SOURCE_KINDS, limit):
        data = storage.get(doc.storage_key)
        document: Document | None = None
        if doc.kind == "PDF":
            document = Document("pdf", data, doc.title)
        elif doc.kind == "HTML":
            text = parse_html(data, doc.url).text
            document = Document("text", text, doc.title) if len(text) <= MAX_TEXT_CHARS else None
        if document is None:
            stats.skip("too_long_or_unsupported")
            db.set_extracted(conn, doc.id, {"skipped": "too long or unsupported format"})
            conn.commit()
            continue

        facts: list[ExtractedFact] = []
        for part in _chunks(document):
            facts += llm.parse(
                purpose="extract_facts",
                system=FACT_SYSTEM,
                user=fact_user_prompt(topics, doc.url),
                output_type=FactExtraction,
                effort=settings.check_effort,
                document=part,
            ).output.facts
        stats.documents_read += 1

        known: dict[str, set[str]] = {}
        added = 0
        for fact in facts:
            topic_id = topic_ids.get(fact.topic_path)
            statement = " ".join(fact.statement.split())
            if topic_id is None:
                stats.skip("unknown_topic")
                continue
            if not 20 <= len(statement) <= 600:
                stats.skip("bad_length")
                continue
            seen = known.setdefault(topic_id, db.existing_fact_statements(conn, topic_id))
            if _normalise(statement) in seen:
                stats.skip("duplicate")
                continue
            months = fact.recheck_after_months
            db.insert_fact(
                conn,
                topic_id=topic_id,
                statement=statement,
                source_url=doc.url,
                source_document_id=doc.id,
                recheck_months=months if months and 0 < months <= 120 else None,
            )
            seen.add(_normalise(statement))
            added += 1
        stats.facts_added += added
        db.set_extracted(conn, doc.id, {"facts": added})
        conn.commit()
    return stats


def _chunks(document: Document) -> list[Document]:
    """A long PDF as consecutive parts of PDF_CHUNK_PAGES pages, so a whole textbook is read
    closely rather than skimmed (and stays within the per-request page limit)."""
    pages = page_count(document)
    if pages is None or pages <= PDF_CHUNK_PAGES + 10:
        return [document]
    return [
        subset(document, start, min(start + PDF_CHUNK_PAGES - 1, pages))
        for start in range(1, pages + 1, PDF_CHUNK_PAGES)
    ]
