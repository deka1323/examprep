"""Database access. The engine reads the catalog and question bank, and writes only to its own
tables: pipeline_runs, llm_usage and question_drafts (never to questions: promotion is the API's
job, after review). The schema is owned by Prisma migrations in packages/db."""

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .ids import uuid7
from .pricing import Usage


@contextmanager
def connect(url: str) -> Iterator[psycopg.Connection[dict[str, Any]]]:
    with psycopg.connect(url, row_factory=dict_row, application_name="content-engine") as conn:
        yield conn


@dataclass(frozen=True)
class Target:
    id: str
    topic_id: str
    topic_path: str
    topic_name: str
    topic_notes: str | None
    subject_code: str
    subject_name: str
    explanation_required: bool
    difficulty: str
    exam_paper: str | None
    priority: int
    target_count: int
    published: int
    pending: int

    @property
    def gap(self) -> int:
        return max(self.target_count - self.published - self.pending, 0)


_TARGET_SELECT = """
SELECT t.id::text, t.topic_id::text, tp.path AS topic_path, tp.name_en AS topic_name,
       tp.generation_notes AS topic_notes, s.code AS subject_code, s.name_en AS subject_name,
       s.explanation_required, t.difficulty::text, t.priority, t.target_count,
       CASE WHEN p.id IS NULL THEN NULL ELSE e.code || '/' || p.code END AS exam_paper,
       (SELECT count(*) FROM questions q JOIN question_topics qt ON qt.question_id = q.id
         WHERE qt.topic_id = t.topic_id AND qt.is_primary AND q.status = 'PUBLISHED'
           AND q.difficulty = t.difficulty)::int AS published,
       (SELECT count(*) FROM question_drafts d
         WHERE d.status IN ('PENDING_CHECKS', 'NEEDS_REVIEW')
           AND d.payload -> 'topicPaths' ->> 0 = tp.path
           AND d.payload ->> 'difficulty' = t.difficulty::text)::int AS pending
  FROM generation_targets t
  JOIN topics tp ON tp.id = t.topic_id
  JOIN subjects s ON s.id = tp.subject_id
  LEFT JOIN exam_papers p ON p.id = t.exam_paper_id
  LEFT JOIN exams e ON e.id = p.exam_id
"""


def _target(row: dict[str, Any]) -> Target:
    return Target(**row)


def load_target(conn: psycopg.Connection[dict[str, Any]], target_id: str) -> Target | None:
    row = conn.execute(_TARGET_SELECT + " WHERE t.id = %s", (target_id,)).fetchone()
    return _target(row) if row else None


def targets_with_gaps(conn: psycopg.Connection[dict[str, Any]], limit: int) -> list[Target]:
    """Enabled targets still short of their count (published + waiting for review), most
    important and emptiest first."""
    rows = conn.execute(_TARGET_SELECT + " WHERE t.is_enabled AND tp.is_active ").fetchall()
    targets = [_target(row) for row in rows]
    targets = [target for target in targets if target.gap > 0]
    targets.sort(key=lambda target: (-target.priority, -target.gap))
    return targets[:limit]


@dataclass(frozen=True)
class Fact:
    id: str
    statement_en: str
    source_url: str | None


def verified_facts(conn: psycopg.Connection[dict[str, Any]], topic_id: str) -> list[Fact]:
    """Verified, still-current facts for a topic and its subtopics."""
    rows = conn.execute(
        """
        SELECT f.id::text, f.statement_en, f.source_url
          FROM fact_entries f
          JOIN topics t ON t.id = f.topic_id
          JOIN topics root ON root.id = %s
         WHERE (t.id = root.id OR t.path LIKE root.path || '/%%')
           AND f.verified_at IS NOT NULL
           AND (f.recheck_after IS NULL OR f.recheck_after > now())
         ORDER BY f.created_at
         LIMIT 200
        """,
        (topic_id,),
    ).fetchall()
    return [Fact(**row) for row in rows]


def recent_stems(
    conn: psycopg.Connection[dict[str, Any]], topic_path: str, limit: int = 40
) -> list[str]:
    """Stems already in the bank or the queue for this topic, so new ones differ from them."""
    rows = conn.execute(
        """
        (SELECT tr.stem FROM questions q
           JOIN question_topics qt ON qt.question_id = q.id
           JOIN topics t ON t.id = qt.topic_id
           JOIN question_translations tr ON tr.question_id = q.id AND tr.language = 'EN'
          WHERE t.path = %(path)s AND q.status <> 'RETIRED'
          ORDER BY q.created_at DESC LIMIT %(limit)s)
        UNION ALL
        (SELECT d.payload -> 'translations' -> 'en' ->> 'stem' FROM question_drafts d
          WHERE d.payload -> 'topicPaths' ->> 0 = %(path)s
            AND d.status IN ('PENDING_CHECKS', 'NEEDS_REVIEW')
          ORDER BY d.created_at DESC LIMIT %(limit)s)
        """,
        {"path": topic_path, "limit": limit},
    ).fetchall()
    return [row["stem"] for row in rows if row["stem"]]


def existing_hashes(conn: psycopg.Connection[dict[str, Any]], hashes: list[str]) -> set[str]:
    if not hashes:
        return set()
    rows = conn.execute(
        "SELECT content_hash FROM questions WHERE content_hash = ANY(%s)", (hashes,)
    ).fetchall()
    return {row["content_hash"] for row in rows}


def create_run(
    conn: psycopg.Connection[dict[str, Any]], flow: str, trigger: str, parameters: dict[str, Any]
) -> str:
    run_id = uuid7()
    conn.execute(
        """INSERT INTO pipeline_runs (id, flow, status, trigger, parameters, started_at)
           VALUES (%s, %s, 'RUNNING', %s, %s, now())""",
        (run_id, flow, trigger, Jsonb(parameters)),
    )
    conn.commit()
    return run_id


def finish_run(
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    *,
    status: str,
    stats: dict[str, Any],
    cost_usd: Decimal,
    error: str | None = None,
) -> None:
    conn.execute(
        """UPDATE pipeline_runs SET status = %s, stats = %s, cost_usd = %s, error = %s,
                  finished_at = now() WHERE id = %s""",
        (status, Jsonb(stats), cost_usd, error, run_id),
    )
    conn.commit()


def record_usage(
    conn: psycopg.Connection[dict[str, Any]], run_id: str, purpose: str, usage: Usage
) -> None:
    conn.execute(
        """INSERT INTO llm_usage (id, run_id, model, purpose, input_tokens, output_tokens,
                                  cache_read_tokens, cache_write_tokens, cost_usd)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (
            uuid7(),
            run_id,
            usage.model,
            purpose,
            usage.input_tokens,
            usage.output_tokens,
            usage.cache_read_tokens,
            usage.cache_write_tokens,
            usage.cost_usd,
        ),
    )
    conn.commit()


def insert_draft(
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    *,
    status: str,
    payload: dict[str, Any],
    checks: dict[str, Any],
    confidence: float,
    reject_reason: str | None,
) -> str:
    draft_id = uuid7()
    conn.execute(
        """INSERT INTO question_drafts (id, run_id, status, payload, checks, confidence,
                                        reject_reason)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (draft_id, run_id, status, Jsonb(payload), Jsonb(checks), confidence, reject_reason),
    )
    return draft_id
