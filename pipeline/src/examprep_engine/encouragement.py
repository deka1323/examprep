"""The tips, motivation and reminder library (content_items).

Weekly, the engine writes a fresh batch of each kind in Assamese and English, tagged with the
situations they suit (exam near, streak lost, festival days…). Items are stored as DRAFT; the
admin approves them in Tips & reminders before the app or push notifications use them.
"""

from dataclasses import dataclass, field
from typing import Any

import psycopg
from pydantic import BaseModel

from .config import Settings
from .generation import Spend
from .ids import uuid7
from .llm import LLM
from .prompts import ENCOURAGEMENT_SYSTEM, encouragement_user_prompt

KINDS = ["TIP", "MOTIVATION", "REMINDER", "STUDY_HACK", "EXAM_STRATEGY"]
TAGS = [
    "exam_near",
    "exam_far",
    "application_open",
    "result_day",
    "first_week",
    "streak_lost",
    "streak_milestone",
    "low_score",
    "high_score",
    "inactive",
    "morning",
    "evening",
    "weekend",
    "festival:bihu",
    "festival:durga_puja",
    "festival:diwali",
    "festival:eid",
    "festival:christmas",
]
MAX_LENGTH = {"REMINDER": 120}
DEFAULT_MAX = 280


class Message(BaseModel):
    title_en: str | None
    body_en: str
    title_as: str | None
    body_as: str
    tags: list[str]


class MessageBatch(BaseModel):
    messages: list[Message]


@dataclass
class EncouragementStats:
    added: dict[str, int] = field(default_factory=dict)
    skipped: dict[str, int] = field(default_factory=dict)

    def skip(self, reason: str) -> None:
        self.skipped[reason] = self.skipped.get(reason, 0) + 1

    def as_json(self) -> dict[str, Any]:
        return {"added": self.added, "skipped": self.skipped}


def _normalise(text: str) -> str:
    return " ".join(text.lower().split())


def write_encouragement(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    settings: Settings,
    *,
    spend: Spend,
    per_kind: int = 6,
) -> EncouragementStats:
    stats = EncouragementStats()
    for kind in KINDS:
        existing_rows = conn.execute(
            """SELECT body FROM content_items WHERE kind = %s::"ContentItemKind"
                AND status <> 'ARCHIVED' AND language = 'EN' ORDER BY created_at DESC LIMIT 200""",
            (kind,),
        ).fetchall()
        existing = [row["body"] for row in existing_rows]
        known = {_normalise(text) for text in existing}
        spend.ensure_room()
        batch = llm.parse(
            purpose="write_encouragement",
            system=ENCOURAGEMENT_SYSTEM,
            user=encouragement_user_prompt(kind, per_kind, TAGS, existing),
            output_type=MessageBatch,
            effort=settings.check_effort,
        ).output
        limit = MAX_LENGTH.get(kind, DEFAULT_MAX)
        added = 0
        for message in batch.messages:
            body_en, body_as = message.body_en.strip(), message.body_as.strip()
            if not body_en or not body_as:
                stats.skip("empty")
                continue
            if len(body_en) > limit or len(body_as) > limit:
                stats.skip("too_long")
                continue
            if _normalise(body_en) in known:
                stats.skip("duplicate")
                continue
            tags = sorted({tag for tag in message.tags if tag in TAGS})
            for language, title, body in (
                ("EN", message.title_en, body_en),
                ("AS", message.title_as, body_as),
            ):
                conn.execute(
                    """INSERT INTO content_items (id, kind, language, title, body, tags, status,
                                                  is_generated)
                       VALUES (%s, %s::"ContentItemKind", %s::"Language", %s, %s, %s, 'DRAFT',
                               true)""",
                    (uuid7(), kind, language, (title or "").strip() or None, body, tags),
                )
            known.add(_normalise(body_en))
            added += 1
        stats.added[kind] = added
        conn.commit()
    return stats
