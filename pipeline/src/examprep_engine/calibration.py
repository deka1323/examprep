"""Nightly question statistics, difficulty calibration and automatic suspension.

From real answers (last 12 months):
- question_stats: attempts, correct, skipped, average time, share correct (p-value), how often
  each option was picked, and the point-biserial correlation between getting the question right
  and the student's overall accuracy;
- difficulty re-labelled from the p-value once a question has enough attempts, with an
  item-response difficulty b = ln((1 - p) / p);
- questions SUSPENDED when strong students miss them more than weak ones (likely a wrong key) or
  when several students report them. Suspended questions leave circulation at once and wait in
  the admin's Flagged questions page; every suspension is audited and announced (outbox).
"""

import math
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from .config import Settings
from .ids import uuid7

#: Students need this many answers before their overall accuracy is trusted as "ability".
MIN_ANSWERS_FOR_ABILITY = 20


@dataclass
class CalibrationStats:
    questions_updated: int = 0
    relabelled: int = 0
    suspended: int = 0

    def as_json(self) -> dict[str, Any]:
        return {
            "questionsUpdated": self.questions_updated,
            "relabelled": self.relabelled,
            "suspended": self.suspended,
        }


def difficulty_for(p_value: float) -> str:
    if p_value >= 0.7:
        return "EASY"
    if p_value >= 0.4:
        return "MEDIUM"
    return "HARD"


def irt_difficulty(p_value: float) -> float:
    """Rasch-style difficulty from the share correct, clipped away from 0 and 1."""
    p = min(max(p_value, 0.01), 0.99)
    return round(math.log((1 - p) / p), 4)


def ensure_answer_partitions(conn: psycopg.Connection[dict[str, Any]]) -> None:
    """Answers are stored in monthly partitions; the next three months must always exist.
    (A month missing would send that month's answers to the default partition, which then
    blocks creating it.) Idempotent; part of the nightly maintenance."""
    conn.execute("SELECT ensure_attempt_answer_partitions(3)")
    conn.commit()


def calibrate(conn: psycopg.Connection[dict[str, Any]], settings: Settings) -> CalibrationStats:
    stats = CalibrationStats()
    ensure_answer_partitions(conn)
    rows = conn.execute(
        """
        WITH answers AS (
          SELECT question_id, user_id, is_correct, selected_option, time_ms
            FROM attempt_answers WHERE answered_at > now() - interval '365 days'
        ),
        ability AS (
          SELECT user_id, avg(is_correct::int)::float8 AS ability
            FROM answers WHERE is_correct IS NOT NULL
           GROUP BY user_id HAVING count(*) >= %(min_answers)s
        )
        SELECT a.question_id::text AS question_id,
               count(*)::int AS attempts,
               (count(*) FILTER (WHERE a.is_correct))::int AS correct,
               (count(*) FILTER (WHERE a.selected_option IS NULL))::int AS skipped,
               avg(a.time_ms)::int AS avg_time_ms,
               corr(a.is_correct::int, ab.ability) FILTER (WHERE a.is_correct IS NOT NULL)
                 AS point_biserial
          FROM answers a LEFT JOIN ability ab USING (user_id)
         GROUP BY a.question_id
        """,
        {"min_answers": MIN_ANSWERS_FOR_ABILITY},
    ).fetchall()

    picks: dict[str, dict[int, int]] = {}
    for row in conn.execute(
        """SELECT question_id::text AS question_id, selected_option, count(*)::int AS n
             FROM attempt_answers
            WHERE answered_at > now() - interval '365 days' AND selected_option IS NOT NULL
            GROUP BY question_id, selected_option"""
    ).fetchall():
        picks.setdefault(row["question_id"], {})[row["selected_option"]] = row["n"]
    option_counts = {
        row["id"]: row["option_count"]
        for row in conn.execute("SELECT id::text, option_count FROM questions").fetchall()
    }

    for row in rows:
        answered = row["attempts"] - row["skipped"]
        p_value = row["correct"] / answered if answered else None
        count = option_counts.get(row["question_id"], 4)
        option_picks = [picks.get(row["question_id"], {}).get(i, 0) for i in range(count)]
        conn.execute(
            """INSERT INTO question_stats (question_id, attempts, correct, skipped, avg_time_ms,
                                           p_value, point_biserial, option_picks, computed_at)
               VALUES (%(id)s, %(attempts)s, %(correct)s, %(skipped)s, %(avg)s, %(p)s, %(pb)s,
                       %(picks)s, now())
               ON CONFLICT (question_id) DO UPDATE SET
                 attempts = EXCLUDED.attempts, correct = EXCLUDED.correct,
                 skipped = EXCLUDED.skipped, avg_time_ms = EXCLUDED.avg_time_ms,
                 p_value = EXCLUDED.p_value, point_biserial = EXCLUDED.point_biserial,
                 option_picks = EXCLUDED.option_picks, computed_at = now()""",
            {
                "id": row["question_id"],
                "attempts": row["attempts"],
                "correct": row["correct"],
                "skipped": row["skipped"],
                "avg": row["avg_time_ms"],
                "p": p_value,
                "pb": row["point_biserial"],
                "picks": Jsonb(option_picks),
            },
        )
        stats.questions_updated += 1
        if p_value is not None and answered >= settings.calibration_min_attempts:
            label = difficulty_for(p_value)
            previous = conn.execute(
                """UPDATE questions q SET irt_difficulty = %s, calibrated_at = now(),
                          difficulty = %s::"Difficulty", updated_at = now()
                     FROM (SELECT difficulty::text AS old FROM questions WHERE id = %s) o
                    WHERE q.id = %s RETURNING o.old""",
                (irt_difficulty(p_value), label, row["question_id"], row["question_id"]),
            ).fetchone()
            if previous and previous["old"] != label:
                stats.relabelled += 1

    # Open student reports per question.
    conn.execute(
        """UPDATE question_stats s SET open_reports = coalesce(r.n, 0)
             FROM (SELECT q.id, (SELECT count(*) FROM question_reports r
                                  WHERE r.question_id = q.id AND r.status = 'OPEN')::int AS n
                     FROM questions q) r
            WHERE s.question_id = r.id AND s.open_reports IS DISTINCT FROM r.n"""
    )

    suspended = conn.execute(
        """
        UPDATE questions q SET status = 'SUSPENDED', updated_at = now(),
               suspended_reason = CASE
                 WHEN s.open_reports >= %(reports)s
                   THEN s.open_reports || ' open reports from students'
                 ELSE 'Statistics: stronger students miss it more often than weaker ones '
                      || '(point-biserial ' || round(s.point_biserial::numeric, 2)
                      || ' over ' || s.attempts || ' answers): likely a wrong answer key'
               END
          FROM question_stats s
         WHERE s.question_id = q.id AND q.status = 'PUBLISHED'
           AND (s.open_reports >= %(reports)s
                OR (s.attempts >= %(min_attempts)s AND s.point_biserial < %(pb)s))
        RETURNING q.id::text AS id, q.suspended_reason
        """,
        {
            "reports": settings.suspend_open_reports,
            "min_attempts": settings.calibration_min_attempts,
            "pb": settings.suspend_point_biserial,
        },
    ).fetchall()
    for row in suspended:
        conn.execute(
            """INSERT INTO outbox_events (type, aggregate_id, payload)
               VALUES ('question.suspended', %s, %s)""",
            (row["id"], Jsonb({"questionId": row["id"], "reason": row["suspended_reason"]})),
        )
        conn.execute(
            """INSERT INTO audit_logs (id, actor_type, action, entity, entity_id, after)
               VALUES (%s, 'pipeline', 'question.suspend', 'questions', %s, %s)""",
            (uuid7(), row["id"], Jsonb({"reason": row["suspended_reason"]})),
        )
    stats.suspended = len(suspended)
    conn.commit()
    return stats
