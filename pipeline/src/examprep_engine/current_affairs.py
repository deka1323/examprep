"""Daily current affairs.

1. Questions from fresh facts: verified current-affairs facts from the last week that no
   question uses yet become drafts (reviewed like every other draft).
2. The day's quiz: questions approved in the last two weeks that no earlier current-affairs quiz
   used are assembled into today's quiz, titled in English and Assamese.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg

from . import db
from .config import Settings
from .embeddings import Embedder
from .generation import Spend, generate_for_target
from .ids import uuid7
from .llm import LLM

IST = ZoneInfo("Asia/Kolkata")
FACT_WINDOW_DAYS = 7
QUESTION_WINDOW_DAYS = 14
QUIZ_SIZE = 10
MIN_QUIZ_SIZE = 5

ASSAMESE_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")
ASSAMESE_MONTHS = [
    "জানুৱাৰী",
    "ফেব্ৰুৱাৰী",
    "মাৰ্চ",
    "এপ্ৰিল",
    "মে'",
    "জুন",
    "জুলাই",
    "আগষ্ট",
    "ছেপ্তেম্বৰ",
    "অক্টোবৰ",
    "নৱেম্বৰ",
    "ডিচেম্বৰ",
]


def titles(day: date) -> tuple[str, str]:
    english = f"Current affairs · {day.day} {day.strftime('%B %Y')}"
    assamese = (
        f"সাম্প্ৰতিক পৰিঘটনা · {str(day.day).translate(ASSAMESE_DIGITS)} "
        f"{ASSAMESE_MONTHS[day.month - 1]} {str(day.year).translate(ASSAMESE_DIGITS)}"
    )
    return english, assamese


@dataclass
class CurrentAffairsStats:
    topics: int = 0
    drafts: int = 0
    quiz: dict[str, Any] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {"topics": self.topics, "drafts": self.drafts, "quiz": self.quiz}


def questions_from_fresh_facts(
    conn: psycopg.Connection[dict[str, Any]],
    llm: LLM,
    settings: Settings,
    *,
    run_id: str,
    spend: Spend,
    embedder: Embedder | None,
    per_topic: int = 5,
) -> CurrentAffairsStats:
    stats = CurrentAffairsStats()
    for topic_id, facts in db.fresh_current_affairs_facts(conn, FACT_WINDOW_DAYS).items():
        count = min(per_topic, len(facts))
        target = db.topic_target(conn, topic_id, "EASY", count)
        result = generate_for_target(
            conn,
            llm,
            settings,
            run_id=run_id,
            target=target,
            count=count,
            spend=spend,
            embedder=embedder,
            facts=facts,
        )
        stats.topics += 1
        stats.drafts += result.generated
    return stats


def assemble_daily_quiz(
    conn: psycopg.Connection[dict[str, Any]], today: date | None = None
) -> dict[str, Any]:
    """Builds today's current-affairs quiz once; returns what happened."""
    today = today or datetime.now(IST).date()
    start = datetime.combine(today, time.min, IST)
    existing = conn.execute(
        """SELECT id::text FROM quizzes
            WHERE kind = 'CURRENT_AFFAIRS' AND available_from = %s""",
        (start,),
    ).fetchone()
    if existing:
        return {"status": "exists", "quizId": existing["id"]}

    questions = conn.execute(
        """
        SELECT q.id::text FROM questions q
         WHERE q.status = 'PUBLISHED' AND q.is_current_affairs
           AND q.published_at > now() - make_interval(days => %s)
           AND (q.valid_until IS NULL OR q.valid_until > now())
           AND NOT EXISTS (SELECT 1 FROM quiz_questions qq JOIN quizzes z ON z.id = qq.quiz_id
                            WHERE qq.question_id = q.id AND z.kind = 'CURRENT_AFFAIRS')
         ORDER BY q.published_at DESC
         LIMIT %s
        """,
        (QUESTION_WINDOW_DAYS, QUIZ_SIZE),
    ).fetchall()
    if len(questions) < MIN_QUIZ_SIZE:
        return {"status": "not_enough_questions", "available": len(questions)}

    quiz_id = uuid7()
    title_en, title_as = titles(today)
    conn.execute(
        """INSERT INTO quizzes (id, kind, status, title_en, title_as, mode, question_count,
                                available_from, available_until)
           VALUES (%s, 'CURRENT_AFFAIRS', 'PUBLISHED', %s, %s, 'MIXED', %s, %s, %s)""",
        (quiz_id, title_en, title_as, len(questions), start, start + timedelta(days=7)),
    )
    for position, row in enumerate(questions):
        conn.execute(
            "INSERT INTO quiz_questions (quiz_id, position, question_id) VALUES (%s, %s, %s)",
            (quiz_id, position, row["id"]),
        )
    conn.commit()
    return {"status": "created", "quizId": quiz_id, "questions": len(questions)}
