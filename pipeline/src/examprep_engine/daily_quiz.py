"""The daily quiz for each active exam paper (home screen): ten questions from the paper's
published syllabus, mixed difficulty, spread over topics by syllabus weight, never repeating a
question used in the paper's daily quizzes in the last 60 days."""

import random
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg

from . import db
from .current_affairs import ASSAMESE_DIGITS, ASSAMESE_MONTHS
from .ids import uuid7

IST = ZoneInfo("Asia/Kolkata")
QUIZ_SIZE = 10
MIN_SIZE = 5
MIX = {"EASY": 4, "MEDIUM": 4, "HARD": 2}
NO_REPEAT_DAYS = 60


def titles(day: date) -> tuple[str, str]:
    return (
        f"Daily quiz · {day.day} {day.strftime('%B %Y')}",
        f"দৈনিক কুইজ · {str(day.day).translate(ASSAMESE_DIGITS)} {ASSAMESE_MONTHS[day.month - 1]}",
    )


def pick_weighted(
    candidates: list[dict[str, Any]], count: int, rng: random.Random
) -> list[dict[str, Any]]:
    """Without replacement; each syllabus topic is represented in proportion to its weight, not
    to how many questions it has (same rule as mock-test assembly in the API)."""
    pool = list(candidates)
    picked: list[dict[str, Any]] = []
    while len(picked) < count and pool:
        per_topic: dict[str, int] = {}
        for c in pool:
            per_topic[c["syllabus_topic_id"]] = per_topic.get(c["syllabus_topic_id"], 0) + 1
        weights = [c["weight"] / per_topic[c["syllabus_topic_id"]] for c in pool]
        index = rng.choices(range(len(pool)), weights=weights, k=1)[0]
        picked.append(pool.pop(index))
    return picked


@dataclass
class DailyQuizStats:
    created: list[str] = field(default_factory=list)
    skipped: dict[str, str] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {"created": self.created, "skipped": self.skipped}


def build_daily_quizzes(
    conn: psycopg.Connection[dict[str, Any]], today: date | None = None
) -> DailyQuizStats:
    stats = DailyQuizStats()
    today = today or datetime.now(IST).date()
    start = datetime.combine(today, time.min, IST)
    for paper in db.papers_with_published_syllabus(conn):
        exists = conn.execute(
            """SELECT 1 FROM quizzes
                WHERE kind = 'DAILY' AND exam_paper_id = %s AND available_from = %s""",
            (paper["paper_id"], start),
        ).fetchone()
        if exists:
            stats.skipped[paper["code"]] = "exists"
            continue
        candidates = db.syllabus_candidates(
            conn, paper["syllabus_id"], NO_REPEAT_DAYS, paper["paper_id"], as_of=start
        )
        rng = random.Random(f"{paper['paper_id']}:{today.isoformat()}")  # noqa: S311 - not security
        chosen: list[dict[str, Any]] = []
        for level, count in MIX.items():
            chosen += pick_weighted([c for c in candidates if c["difficulty"] == level], count, rng)
        # A thin bank at one level is topped up from the others rather than leaving gaps.
        if len(chosen) < QUIZ_SIZE:
            taken = {c["question_id"] for c in chosen}
            rest = [c for c in candidates if c["question_id"] not in taken]
            chosen += pick_weighted(rest, QUIZ_SIZE - len(chosen), rng)
        if len(chosen) < MIN_SIZE:
            stats.skipped[paper["code"]] = f"only {len(chosen)} questions available"
            continue
        order = {"EASY": 0, "MEDIUM": 1, "HARD": 2}
        chosen.sort(key=lambda c: order[c["difficulty"]])  # warm up with easier questions
        quiz_id = uuid7()
        title_en, title_as = titles(today)
        conn.execute(
            """INSERT INTO quizzes (id, kind, status, title_en, title_as, exam_paper_id, mode,
                                    question_count, available_from, available_until)
               VALUES (%s, 'DAILY', 'PUBLISHED', %s, %s, %s, 'MIXED', %s, %s, %s)""",
            (
                quiz_id,
                title_en,
                title_as,
                paper["paper_id"],
                len(chosen),
                start,
                start + timedelta(days=1),
            ),
        )
        for position, candidate in enumerate(chosen):
            conn.execute(
                "INSERT INTO quiz_questions (quiz_id, position, question_id) VALUES (%s, %s, %s)",
                (quiz_id, position, candidate["question_id"]),
            )
        conn.commit()
        stats.created.append(paper["code"])
    return stats
