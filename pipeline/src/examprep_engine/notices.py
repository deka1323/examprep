"""Reads stored notices from official (and aggregator) sources and turns what they say about
exam cycles and dates into change proposals for a reviewer. Nothing here changes live data."""

import json
import logging
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo

import psycopg
from jsonschema import Draft202012Validator
from pydantic import BaseModel

from . import db
from .config import REPO_ROOT, Settings
from .html import parse_html
from .llm import LLM, Document
from .prompts import NOTICE_SYSTEM, notice_user_prompt
from .storage import Storage

log = logging.getLogger(__name__)

CONTRACT = REPO_ROOT / "packages/shared/contracts/exam-cycle-proposal.schema.json"
NOTICE_SOURCE_KINDS = ["OFFICIAL", "AGGREGATOR"]
#: Longest web page text sent to the model; longer pages are skipped and reported, never cut.
MAX_TEXT_CHARS = 150_000

EventType = Literal[
    "NOTIFICATION",
    "APPLICATION_START",
    "APPLICATION_END",
    "FEE_PAYMENT_END",
    "CORRECTION_WINDOW",
    "ADMIT_CARD",
    "PHYSICAL_TEST",
    "EXAM",
    "ANSWER_KEY",
    "RESULT",
    "DOCUMENT_VERIFICATION",
    "OTHER",
]
CycleStatus = Literal[
    "ANTICIPATED",
    "NOTIFIED",
    "APPLICATION_OPEN",
    "APPLICATION_CLOSED",
    "ADMIT_CARD_OUT",
    "EXAM_DONE",
    "RESULT_OUT",
    "COMPLETED",
    "CANCELLED",
]


class ExtractedEvent(BaseModel):
    type: EventType
    paper_code: str | None
    title: str | None
    date: str
    end_date: str | None
    is_tentative: bool
    link: str | None


class ExtractedCycle(BaseModel):
    exam_code: str | None
    label: str
    year: int
    status: CycleStatus
    vacancies: int | None
    official_url: str | None
    notification_url: str | None
    events: list[ExtractedEvent]


class NoticeExtraction(BaseModel):
    relevant: bool
    summary: str
    confidence: float
    cycles: list[ExtractedCycle]


@dataclass
class NoticeStats:
    documents_read: int = 0
    proposals: int = 0
    skipped: dict[str, int] = field(default_factory=dict)

    def skip(self, reason: str) -> None:
        self.skipped[reason] = self.skipped.get(reason, 0) + 1

    def as_json(self) -> dict[str, Any]:
        return {
            "documentsRead": self.documents_read,
            "proposals": self.proposals,
            "skipped": self.skipped,
        }


def _iso(day: str | None) -> str | None:
    """YYYY-MM-DD -> midnight IST as ISO 8601; None for missing or invalid dates."""
    if not day:
        return None
    try:
        return f"{date.fromisoformat(day).isoformat()}T00:00:00+05:30"
    except ValueError:
        return None


def _url(value: str | None) -> str | None:
    return value if value and value.startswith(("https://", "http://")) else None


def to_proposal(cycle: ExtractedCycle, papers: list[str]) -> dict[str, Any]:
    events = []
    for event in cycle.events:
        starts = _iso(event.date)
        if starts is None:
            continue
        events.append(
            {
                "type": event.type,
                "paperCode": event.paper_code if event.paper_code in papers else None,
                "titleEn": event.title.strip()[:200]
                if event.title and event.title.strip()
                else None,
                "startsAt": starts,
                "endsAt": _iso(event.end_date),
                "isTentative": event.is_tentative,
                "linkUrl": _url(event.link),
            }
        )
    events.sort(key=lambda e: (e["startsAt"], e["type"]))
    return {
        "examCode": cycle.exam_code,
        "label": cycle.label.strip()[:80],
        "year": cycle.year,
        "status": cycle.status,
        "vacancies": cycle.vacancies if cycle.vacancies is None or cycle.vacancies >= 0 else None,
        "officialUrl": _url(cycle.official_url),
        "notificationUrl": _url(cycle.notification_url),
        "events": events,
    }


IST = ZoneInfo("Asia/Kolkata")


def _ist(value: datetime | None) -> str | None:
    """Database timestamps come back in UTC; proposals are in IST (midnight IST = 18:30 UTC the
    day before), so convert before comparing dates."""
    return value.astimezone(IST).isoformat() if value is not None else None


def _current_in_proposal_shape(current: dict[str, Any], exam_code: str) -> dict[str, Any]:
    return {
        "examCode": exam_code,
        "label": current["label"],
        "year": current["year"],
        "status": current["status"],
        "vacancies": current["vacancies"],
        "officialUrl": current["official_url"],
        "notificationUrl": current["notification_url"],
        "events": [
            {
                "type": e["type"],
                "paperCode": e["paper_code"],
                "titleEn": e["title_en"],
                "startsAt": _ist(e["starts_at"]),
                "endsAt": _ist(e["ends_at"]),
                "isTentative": e["is_tentative"],
                "linkUrl": e["link_url"],
            }
            for e in current["events"]
        ],
    }


def _document(doc: db.PendingDocument, storage: Storage) -> Document | None:
    data = storage.get(doc.storage_key)
    if doc.kind == "PDF":
        return Document("pdf", data, doc.title)
    if doc.kind == "HTML":
        text = parse_html(data, doc.url).text
        if len(text) > MAX_TEXT_CHARS:
            return None
        return Document("text", text, doc.title)
    return None


def extract_notices(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    storage: Storage,
    settings: Settings,
    *,
    limit: int,
) -> NoticeStats:
    stats = NoticeStats()
    exams = db.catalog_exams(conn)
    by_code = {exam["code"]: exam for exam in exams}
    validator = Draft202012Validator(json.loads(CONTRACT.read_text()))

    for doc in db.pending_documents(conn, NOTICE_SOURCE_KINDS, limit):
        document = _document(doc, storage)
        if document is None:
            stats.skip("too_long_or_unsupported")
            db.set_extracted(conn, doc.id, {"skipped": "too long or unsupported format"})
            conn.commit()
            continue
        result = llm.parse(
            purpose="extract_notice",
            system=NOTICE_SYSTEM,
            user=notice_user_prompt(exams, doc.url),
            output_type=NoticeExtraction,
            effort=settings.check_effort,
            document=document,
        ).output
        stats.documents_read += 1

        if result.relevant:
            for cycle in result.cycles:
                exam = by_code.get(cycle.exam_code or "")
                if exam is None:
                    stats.skip("exam_not_in_catalogue")
                    continue
                proposed = to_proposal(cycle, list(exam["papers"]))
                problems = [error.message for error in validator.iter_errors(proposed)]
                if problems:
                    log.warning("proposal from %s breaks the contract: %s", doc.url, problems[:3])
                    stats.skip("invalid_proposal")
                    continue
                current = db.current_cycle(conn, exam["id"], proposed["label"])
                current_shape = (
                    _current_in_proposal_shape(current, exam["code"]) if current else None
                )
                if current_shape is not None and _same(current_shape, proposed):
                    stats.skip("no_change")
                    continue
                if db.pending_proposal_exists(conn, "exam_cycles", proposed):
                    stats.skip("already_proposed")
                    continue
                db.insert_proposal(
                    conn,
                    entity="exam_cycles",
                    entity_id=current["id"] if current else None,
                    current=current_shape,
                    proposed=proposed,
                    summary=result.summary,
                    confidence=round(max(0.0, min(result.confidence, 1.0)) * doc.trust, 3),
                    source_document_id=doc.id,
                )
                stats.proposals += 1
        db.set_extracted(conn, doc.id, result.model_dump())
        conn.commit()
    return stats


def _same(current: dict[str, Any], proposed: dict[str, Any]) -> bool:
    """True when the proposal adds nothing: every proposed field and event already matches."""
    for key in ("status", "vacancies", "officialUrl", "notificationUrl", "year"):
        if proposed[key] is not None and proposed[key] != current[key]:
            return False

    def event_key(e: dict[str, Any]) -> tuple[Any, ...]:
        return (
            e["type"],
            e["paperCode"],
            e["startsAt"][:10],
            (e["endsAt"] or "")[:10],
            e["isTentative"],
        )

    existing = {event_key(e) for e in current["events"]}
    return all(event_key(e) in existing for e in proposed["events"])
