"""Database access. The engine reads the catalog and question bank, and writes only to its own
tables: pipeline_runs, llm_usage and question_drafts (never to questions: promotion is the API's
job, after review). The schema is owned by Prisma migrations in packages/db."""

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .embeddings import to_vector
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
                                  cache_read_tokens, cache_write_tokens, cost_usd, is_batch)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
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
            usage.is_batch,
        ),
    )
    conn.commit()


def spend_since(conn: psycopg.Connection[dict[str, Any]], period: str) -> Decimal:
    """Model spend since the start of the current India-time `period` ('day' or 'month')."""
    assert period in ("day", "month")
    row = conn.execute(
        """SELECT coalesce(sum(cost_usd), 0) AS spent FROM llm_usage
            WHERE created_at >= date_trunc(%s, now() AT TIME ZONE 'Asia/Kolkata')
                                AT TIME ZONE 'Asia/Kolkata'""",
        (period,),
    ).fetchone()
    assert row is not None
    return Decimal(row["spent"])


def engine_budget(
    conn: psycopg.Connection[dict[str, Any]], daily_default: float, monthly_default: float
) -> tuple[Decimal, Decimal]:
    """Today's and this month's caps: the admin's (app_config "engine.budget"), else defaults."""
    row = conn.execute("SELECT value FROM app_config WHERE key = 'engine.budget'").fetchone()
    value = row["value"] if row and isinstance(row["value"], dict) else {}
    daily = value.get("dailyUsd", daily_default)
    monthly = value.get("monthlyUsd", monthly_default)
    return Decimal(str(daily)), Decimal(str(monthly))


def insert_draft(
    conn: psycopg.Connection[dict[str, Any]],
    run_id: str,
    *,
    status: str,
    payload: dict[str, Any],
    checks: dict[str, Any],
    confidence: float,
    reject_reason: str | None,
    embedding: tuple[str, list[float]] | None = None,
    nearest: tuple[str, float] | None = None,
) -> str:
    """`embedding` is (model, vector); `nearest` is (question id, similarity)."""
    draft_id = uuid7()
    conn.execute(
        """INSERT INTO question_drafts (id, run_id, status, payload, checks, confidence,
                                        reject_reason, embedding_model, embedding,
                                        nearest_question_id, nearest_similarity)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::vector, %s, %s)""",
        (
            draft_id,
            run_id,
            status,
            Jsonb(payload),
            Jsonb(checks),
            confidence,
            reject_reason,
            embedding[0] if embedding else None,
            to_vector(embedding[1]) if embedding else None,
            nearest[0] if nearest else None,
            nearest[1] if nearest else None,
        ),
    )
    return draft_id


@dataclass(frozen=True)
class Similar:
    id: str
    label: str
    similarity: float


def nearest_question(
    conn: psycopg.Connection[dict[str, Any]], model: str, vector: list[float]
) -> Similar | None:
    """The most similar question in the bank (any status but retired), by cosine similarity."""
    row = conn.execute(
        """SELECT q.id::text AS id, q.number, 1 - (e.embedding <=> %(v)s::vector) AS similarity
             FROM question_embeddings e JOIN questions q ON q.id = e.question_id
            WHERE e.model = %(model)s AND q.status <> 'RETIRED'
            ORDER BY e.embedding <=> %(v)s::vector
            LIMIT 1""",
        {"v": to_vector(vector), "model": model},
    ).fetchone()
    if row is None:
        return None
    return Similar(row["id"], f"Q#{row['number']}", float(row["similarity"]))


def nearest_open_draft(
    conn: psycopg.Connection[dict[str, Any]], model: str, vector: list[float]
) -> Similar | None:
    """The most similar draft still waiting for review (or approved but not yet promoted)."""
    row = conn.execute(
        """SELECT id::text AS id, 1 - (embedding <=> %(v)s::vector) AS similarity
             FROM question_drafts
            WHERE status IN ('NEEDS_REVIEW', 'APPROVED') AND question_id IS NULL
              AND embedding_model = %(model)s
            ORDER BY embedding <=> %(v)s::vector
            LIMIT 1""",
        {"v": to_vector(vector), "model": model},
    ).fetchone()
    if row is None:
        return None
    return Similar(row["id"], "a draft awaiting review", float(row["similarity"]))


def questions_missing_embeddings(
    conn: psycopg.Connection[dict[str, Any]], model: str, limit: int
) -> list[dict[str, Any]]:
    """Live questions with no embedding from `model` (new, edited, or embedded by an old model)."""
    return conn.execute(
        """SELECT q.id::text AS id, t.stem, t.options
             FROM questions q
             JOIN question_translations t ON t.question_id = q.id AND t.language = 'EN'
             LEFT JOIN question_embeddings e ON e.question_id = q.id AND e.model = %s
            WHERE q.status <> 'RETIRED' AND e.question_id IS NULL
            ORDER BY q.created_at
            LIMIT %s""",
        (model, limit),
    ).fetchall()


def save_question_embedding(
    conn: psycopg.Connection[dict[str, Any]], question_id: str, model: str, vector: list[float]
) -> None:
    conn.execute(
        """INSERT INTO question_embeddings (question_id, model, embedding, updated_at)
           VALUES (%s, %s, %s::vector, now())
           ON CONFLICT (question_id) DO UPDATE
             SET model = EXCLUDED.model, embedding = EXCLUDED.embedding, updated_at = now()""",
        (question_id, model, to_vector(vector)),
    )


# ---- Sources and documents -------------------------------------------------------------------


@dataclass(frozen=True)
class Source:
    id: str
    name: str
    kind: str
    url: str
    trust: float
    needs_browser: bool = False


def due_sources(conn: psycopg.Connection[dict[str, Any]]) -> list[Source]:
    rows = conn.execute(
        """
        SELECT id::text, name, kind::text, url, trust, needs_browser FROM sources
         WHERE is_enabled
           AND (last_crawled_at IS NULL
                OR last_crawled_at + make_interval(mins => crawl_every_minutes) <= now())
         ORDER BY last_crawled_at NULLS FIRST
        """
    ).fetchall()
    return [Source(**row) for row in rows]


def document_known(conn: psycopg.Connection[dict[str, Any]], url: str, content_hash: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM source_documents WHERE url = %s AND content_hash = %s", (url, content_hash)
    ).fetchone()
    return row is not None


def url_seen(conn: psycopg.Connection[dict[str, Any]], url: str) -> bool:
    return (
        conn.execute("SELECT 1 FROM source_documents WHERE url = %s", (url,)).fetchone() is not None
    )


def insert_document(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    source_id: str,
    run_id: str,
    url: str,
    kind: str,
    content_hash: str,
    storage_key: str,
    title: str | None,
) -> str:
    document_id = uuid7()
    conn.execute(
        """INSERT INTO source_documents (id, source_id, url, kind, content_hash, storage_key,
                                         title, run_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
        (document_id, source_id, url, kind, content_hash, storage_key, title, run_id),
    )
    return document_id


def mark_source(
    conn: psycopg.Connection[dict[str, Any]], source_id: str, *, changed: bool, error: str | None
) -> None:
    conn.execute(
        """UPDATE sources SET last_crawled_at = now(), last_error = %s,
                  last_changed_at = CASE WHEN %s THEN now() ELSE last_changed_at END
            WHERE id = %s""",
        (error, changed, source_id),
    )


@dataclass(frozen=True)
class PendingDocument:
    id: str
    url: str
    kind: str
    storage_key: str
    title: str | None
    source_kind: str
    trust: float


def pending_documents(
    conn: psycopg.Connection[dict[str, Any]], source_kinds: list[str], limit: int
) -> list[PendingDocument]:
    rows = conn.execute(
        """
        SELECT d.id::text, d.url, d.kind::text, d.storage_key, d.title,
               s.kind::text AS source_kind, s.trust
          FROM source_documents d JOIN sources s ON s.id = d.source_id
         WHERE d.extracted IS NULL AND s.kind::text = ANY(%s)
         ORDER BY d.fetched_at
         LIMIT %s
        """,
        (source_kinds, limit),
    ).fetchall()
    return [PendingDocument(**row) for row in rows]


def set_extracted(
    conn: psycopg.Connection[dict[str, Any]], document_id: str, extracted: dict[str, Any]
) -> None:
    conn.execute(
        "UPDATE source_documents SET extracted = %s WHERE id = %s", (Jsonb(extracted), document_id)
    )


# ---- Exam catalog, cycles and proposals -------------------------------------------------------


def catalog_exams(conn: psycopg.Connection[dict[str, Any]]) -> list[dict[str, Any]]:
    """Every exam with its papers, for the model to match notices against."""
    return conn.execute(
        """
        SELECT e.id::text, e.code, e.name_en, b.code AS body,
               coalesce(array_agg(p.code ORDER BY p.sort_order)
                        FILTER (WHERE p.id IS NOT NULL), '{}') AS papers
          FROM exams e JOIN recruitment_bodies b ON b.id = e.body_id
          LEFT JOIN exam_papers p ON p.exam_id = e.id
         GROUP BY e.id, b.code ORDER BY e.sort_order
        """
    ).fetchall()


def current_cycle(
    conn: psycopg.Connection[dict[str, Any]], exam_id: str, label: str
) -> dict[str, Any] | None:
    """The cycle with this label and its events, in the proposal shape (for the diff)."""
    cycle = conn.execute(
        """SELECT id::text, label, year, status::text, vacancies, official_url, notification_url
             FROM exam_cycles WHERE exam_id = %s AND lower(label) = lower(%s)""",
        (exam_id, label),
    ).fetchone()
    if cycle is None:
        return None
    events = conn.execute(
        """SELECT ev.type::text, p.code AS paper_code, ev.title_en, ev.starts_at, ev.ends_at,
                  ev.is_tentative, ev.link_url
             FROM exam_events ev LEFT JOIN exam_papers p ON p.id = ev.exam_paper_id
            WHERE ev.cycle_id = %s ORDER BY ev.starts_at""",
        (cycle["id"],),
    ).fetchall()
    return {**cycle, "events": events}


def pending_proposal_exists(
    conn: psycopg.Connection[dict[str, Any]], entity: str, proposed: dict[str, Any]
) -> bool:
    row = conn.execute(
        "SELECT 1 FROM change_proposals WHERE entity = %s AND status = 'PENDING' AND proposed = %s",
        (entity, Jsonb(proposed)),
    ).fetchone()
    return row is not None


def insert_proposal(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    entity: str,
    entity_id: str | None,
    current: dict[str, Any] | None,
    proposed: dict[str, Any],
    summary: str,
    confidence: float,
    source_document_id: str,
) -> str:
    proposal_id = uuid7()
    conn.execute(
        """INSERT INTO change_proposals (id, entity, entity_id, current, proposed, summary,
                                         confidence, source_document_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
        (
            proposal_id,
            entity,
            entity_id,
            Jsonb(current) if current is not None else None,
            Jsonb(proposed),
            summary[:1000],
            confidence,
            source_document_id,
        ),
    )
    return proposal_id


# ---- Fact base ---------------------------------------------------------------------------------


def gk_topic_ids(conn: psycopg.Connection[dict[str, Any]]) -> dict[str, str]:
    """Active GK topics, path → id: the static facts that official answer keys can vouch for
    (current affairs are left out: a past paper's news is stale)."""
    rows = conn.execute(
        """SELECT t.id::text, t.path FROM topics t JOIN subjects s ON s.id = t.subject_id
            WHERE s.code = 'GK' AND t.is_active"""
    ).fetchall()
    return {row["path"]: row["id"] for row in rows}


def fact_topics(conn: psycopg.Connection[dict[str, Any]]) -> list[dict[str, Any]]:
    """Active topics of the fact-grounded subjects (GK, current affairs)."""
    return conn.execute(
        """SELECT t.id::text, t.path, t.name_en FROM topics t JOIN subjects s ON s.id = t.subject_id
            WHERE s.code IN ('GK', 'CURRENT_AFFAIRS') AND t.is_active ORDER BY t.path"""
    ).fetchall()


def existing_fact_statements(conn: psycopg.Connection[dict[str, Any]], topic_id: str) -> set[str]:
    rows = conn.execute(
        "SELECT statement_en FROM fact_entries WHERE topic_id = %s", (topic_id,)
    ).fetchall()
    return {" ".join(row["statement_en"].lower().split()) for row in rows}


def insert_fact(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    topic_id: str,
    statement: str,
    source_url: str,
    source_document_id: str,
    recheck_months: int | None,
    verified: bool = False,
) -> str:
    """`verified` only for facts taken from an authoritative key (an official answer key):
    everything else waits for a reviewer."""
    fact_id = uuid7()
    conn.execute(
        """INSERT INTO fact_entries (id, topic_id, statement_en, source_url, source_document_id,
                                     recheck_after, verified_at)
           VALUES (%s, %s, %s, %s, %s,
                   CASE WHEN %s::int IS NULL THEN NULL
                        ELSE now() + make_interval(months => %s::int) END,
                   CASE WHEN %s THEN now() END)""",
        (
            fact_id,
            topic_id,
            statement,
            source_url,
            source_document_id,
            recheck_months,
            recheck_months,
            verified,
        ),
    )
    return fact_id


# ---- Current affairs --------------------------------------------------------------------------


def fresh_current_affairs_facts(
    conn: psycopg.Connection[dict[str, Any]], days: int
) -> dict[str, list[Fact]]:
    """Verified current-affairs facts from the last `days` days that no question or draft has
    used yet, grouped by topic id."""
    rows = conn.execute(
        """
        SELECT f.topic_id::text AS topic_id, f.id::text AS id, f.statement_en, f.source_url
          FROM fact_entries f
          JOIN topics t ON t.id = f.topic_id
          JOIN subjects s ON s.id = t.subject_id
         WHERE s.code = 'CURRENT_AFFAIRS' AND t.is_active
           AND f.verified_at > now() - make_interval(days => %s)
           AND NOT EXISTS (SELECT 1 FROM question_drafts d
                            WHERE d.payload -> 'factIds' ? f.id::text)
         ORDER BY f.verified_at
        """,
        (days,),
    ).fetchall()
    grouped: dict[str, list[Fact]] = {}
    for row in rows:
        grouped.setdefault(row["topic_id"], []).append(
            Fact(id=row["id"], statement_en=row["statement_en"], source_url=row["source_url"])
        )
    return grouped


def topic_target(
    conn: psycopg.Connection[dict[str, Any]], topic_id: str, difficulty: str, count: int
) -> Target:
    """An ad-hoc target for one topic (not stored), e.g. for this week's current affairs."""
    row = conn.execute(
        """SELECT t.path AS topic_path, t.name_en AS topic_name, t.generation_notes AS topic_notes,
                  s.code AS subject_code, s.name_en AS subject_name, s.explanation_required
             FROM topics t JOIN subjects s ON s.id = t.subject_id WHERE t.id = %s""",
        (topic_id,),
    ).fetchone()
    if row is None:
        raise ValueError(f"topic {topic_id} not found")
    return Target(
        id="",
        topic_id=topic_id,
        difficulty=difficulty,
        exam_paper=None,
        priority=0,
        target_count=count,
        published=0,
        pending=0,
        **row,
    )


# ---- Previous-year papers ----------------------------------------------------------------------


def pyq_examples(
    conn: psycopg.Connection[dict[str, Any]], topic_path: str, limit: int = 5
) -> list[str]:
    """Published official previous-year questions on a topic (and its subtopics), newest first."""
    rows = conn.execute(
        """
        SELECT tr.stem FROM questions q
          JOIN question_topics qt ON qt.question_id = q.id AND qt.is_primary
          JOIN topics t ON t.id = qt.topic_id
          JOIN question_translations tr ON tr.question_id = q.id AND tr.language = 'EN'
         WHERE q.status = 'PUBLISHED' AND q.origin = 'PYQ_OFFICIAL'
           AND (t.path = %(path)s OR t.path LIKE %(path)s || '/%%')
         ORDER BY q.pyq_year DESC NULLS LAST, q.created_at DESC
         LIMIT %(limit)s
        """,
        {"path": topic_path, "limit": limit},
    ).fetchall()
    return [row["stem"] for row in rows]


def all_topics(conn: psycopg.Connection[dict[str, Any]]) -> list[dict[str, Any]]:
    return conn.execute(
        "SELECT id::text, path, name_en FROM topics WHERE is_active ORDER BY path"
    ).fetchall()


@dataclass(frozen=True)
class PyqImport:
    id: str
    exam_paper_id: str
    year: int
    paper_url: str
    answer_key_url: str | None
    #: Where a budget-stopped import carries on (None: from the start), and its drafts so far.
    resume_from: int | None = None
    drafts_created: int | None = None


def pending_pyq_imports(conn: psycopg.Connection[dict[str, Any]], limit: int) -> list[PyqImport]:
    rows = conn.execute(
        """SELECT id::text, exam_paper_id::text, year, paper_url, answer_key_url, resume_from,
                  drafts_created
             FROM pyq_imports WHERE status = 'PENDING' ORDER BY created_at LIMIT %s""",
        (limit,),
    ).fetchall()
    return [PyqImport(**row) for row in rows]


def set_pyq_status(
    conn: psycopg.Connection[dict[str, Any]],
    import_id: str,
    status: str,
    *,
    error: str | None = None,
    found: int | None = None,
    drafts: int | None = None,
    document_id: str | None = None,
) -> None:
    conn.execute(
        """UPDATE pyq_imports SET status = %s::"PyqImportStatus", error = %s,
                  questions_found = coalesce(%s, questions_found),
                  drafts_created = coalesce(%s, drafts_created),
                  source_document_id = coalesce(%s::uuid, source_document_id),
                  resume_from = CASE WHEN %s = 'DONE' THEN NULL ELSE resume_from END,
                  finished_at = CASE WHEN %s IN ('DONE', 'FAILED') THEN now() ELSE finished_at END
            WHERE id = %s""",
        (status, error, found, drafts, document_id, status, status, import_id),
    )
    conn.commit()


def set_pyq_progress(
    conn: psycopg.Connection[dict[str, Any]],
    import_id: str,
    *,
    next_question: int,
    found: int,
    drafts: int,
) -> None:
    """Records how far an import got, in the same transaction as the batch's drafts."""
    conn.execute(
        """UPDATE pyq_imports SET resume_from = %s, questions_found = %s, drafts_created = %s
            WHERE id = %s""",
        (next_question, found, drafts, import_id),
    )


def insert_unlinked_document(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    run_id: str,
    url: str,
    kind: str,
    content_hash: str,
    storage_key: str,
    title: str | None,
    job: str = "pyq-import",
) -> str:
    """A document fetched for a specific job (not from a watched source), already processed."""
    document_id = uuid7()
    conn.execute(
        """INSERT INTO source_documents (id, url, kind, content_hash, storage_key, title, run_id,
                                         extracted)
           VALUES (%s, %s, %s, %s, %s, %s, %s, jsonb_build_object('job', %s::text))
           ON CONFLICT (url, content_hash) DO NOTHING""",
        (document_id, url, kind, content_hash, storage_key, title, run_id, job),
    )
    row = conn.execute(
        "SELECT id::text FROM source_documents WHERE url = %s AND content_hash = %s",
        (url, content_hash),
    ).fetchone()
    assert row is not None
    return str(row["id"])


def save_document_file(
    conn: psycopg.Connection[dict[str, Any]], document_id: str, data: bytes | str
) -> None:
    """Keeps an official question paper's PDF where the app can serve it to students."""
    conn.execute(
        """INSERT INTO source_document_files (document_id, bytes) VALUES (%s, %s)
           ON CONFLICT (document_id) DO NOTHING""",
        (document_id, data),
    )


# ---- Reference library ------------------------------------------------------------------------


@dataclass(frozen=True)
class ReferenceCollection:
    id: str
    name: str
    kind: str
    rights: str
    exam_paper_id: str | None
    paper_name: str | None
    year: int | None
    url: str | None
    text: str | None
    answer_key_url: str | None


def pending_reference_collections(
    conn: psycopg.Connection[dict[str, Any]], limit: int
) -> list[ReferenceCollection]:
    rows = conn.execute(
        """SELECT c.id::text, c.name, c.kind::text, c.rights::text,
                  c.exam_paper_id::text, e.name_en || ' / ' || p.name_en AS paper_name,
                  c.year, c.url, c.text, c.answer_key_url
             FROM reference_collections c
             LEFT JOIN exam_papers p ON p.id = c.exam_paper_id
             LEFT JOIN exams e ON e.id = p.exam_id
            WHERE c.status = 'PENDING'
              -- A paper a previous-year import is reading fills its collection as it goes;
              -- this job takes it over only if that import fails.
              AND NOT EXISTS (SELECT 1 FROM pyq_imports i
                               WHERE i.paper_url = c.url AND i.status <> 'FAILED')
            ORDER BY c.created_at LIMIT %s""",
        (limit,),
    ).fetchall()
    return [ReferenceCollection(**row) for row in rows]


def reference_collection_for_paper(
    conn: psycopg.Connection[dict[str, Any]],
    *,
    url: str,
    exam_paper_id: str,
    year: int,
    answer_key_url: str | None,
) -> ReferenceCollection:
    """The reference collection a previous-year import fills: the one already queued for the
    same paper, or a new one for it."""
    select = """SELECT c.id::text, c.name, c.kind::text, c.rights::text,
                       c.exam_paper_id::text, e.name_en || ' / ' || p.name_en AS paper_name,
                       c.year, c.url, c.text, c.answer_key_url
                  FROM reference_collections c
                  LEFT JOIN exam_papers p ON p.id = c.exam_paper_id
                  LEFT JOIN exams e ON e.id = p.exam_id"""
    row = conn.execute(
        select + " WHERE c.url = %s AND c.status <> 'FAILED' ORDER BY c.created_at LIMIT 1",
        (url,),
    ).fetchone()
    if row is None:
        collection_id = uuid7()
        conn.execute(
            """INSERT INTO reference_collections
                      (id, name, kind, rights, exam_paper_id, year, url, answer_key_url, notes)
               SELECT %s, e.name_en || ', ' || p.name_en || ', ' || %s || ' (official paper)',
                      'OFFICIAL_PAPER', 'OFFICIAL', p.id, %s, %s, %s,
                      'Filled by the previous-year paper import.'
                 FROM exam_papers p JOIN exams e ON e.id = p.exam_id WHERE p.id = %s""",
            (collection_id, year, year, url, answer_key_url, exam_paper_id),
        )
        row = conn.execute(select + " WHERE c.id = %s", (collection_id,)).fetchone()
    assert row is not None
    return ReferenceCollection(**row)


def reference_question_count(conn: psycopg.Connection[dict[str, Any]], collection_id: str) -> int:
    row = conn.execute(
        "SELECT count(*) AS n FROM reference_questions WHERE collection_id = %s", (collection_id,)
    ).fetchone()
    assert row is not None
    return int(row["n"])


def set_reference_status(
    conn: psycopg.Connection[dict[str, Any]],
    collection_id: str,
    status: str,
    *,
    error: str | None = None,
    found: int | None = None,
    added: int | None = None,
    document_id: str | None = None,
) -> None:
    conn.execute(
        """UPDATE reference_collections SET status = %s::"ReferenceImportStatus", error = %s,
                  questions_found = coalesce(%s, questions_found),
                  questions_added = coalesce(%s, questions_added),
                  source_document_id = coalesce(%s::uuid, source_document_id),
                  finished_at = CASE WHEN %s IN ('DONE', 'FAILED') THEN now() ELSE finished_at END
            WHERE id = %s""",
        (status, error, found, added, document_id, status, collection_id),
    )
    conn.commit()


def insert_reference_question(
    conn: psycopg.Connection[dict[str, Any]], row: dict[str, Any]
) -> str | None:
    """Adds one reference question; None when the same question is already in the library."""
    inserted = conn.execute(
        """INSERT INTO reference_questions
                  (id, collection_id, exam_paper_id, year, topic_id, format, difficulty, number,
                   stem_en, options_en, stem_as, options_as, correct_option, pattern, content_hash)
           SELECT %(id)s, %(collection_id)s, %(exam_paper_id)s, %(year)s,
                  (SELECT id FROM topics WHERE path = %(topic_path)s),
                  %(format)s::"QuestionFormat", %(difficulty)s::"Difficulty", %(number)s,
                  %(stem_en)s, %(options_en)s, %(stem_as)s, %(options_as)s, %(correct_option)s,
                  %(pattern)s, %(content_hash)s
           ON CONFLICT (content_hash) DO NOTHING
           RETURNING id::text""",
        {**row, "id": uuid7()},
    ).fetchone()
    return None if inserted is None else str(inserted["id"])


def references_missing_embeddings(
    conn: psycopg.Connection[dict[str, Any]], model: str, limit: int
) -> list[dict[str, Any]]:
    """Reference questions with no embedding from `model`, oldest first."""
    return conn.execute(
        """SELECT id::text AS id, coalesce(stem_en, stem_as) AS stem,
                  CASE WHEN stem_en IS NOT NULL THEN options_en ELSE options_as END AS options
             FROM reference_questions
            WHERE embedding IS NULL OR embedding_model IS DISTINCT FROM %s
            ORDER BY created_at
            LIMIT %s""",
        (model, limit),
    ).fetchall()


def save_reference_embedding(
    conn: psycopg.Connection[dict[str, Any]], reference_id: str, model: str, vector: list[float]
) -> None:
    conn.execute(
        """UPDATE reference_questions SET embedding = %s::vector, embedding_model = %s
            WHERE id = %s""",
        (to_vector(vector), model, reference_id),
    )


# ---- Daily quizzes -----------------------------------------------------------------------------


def papers_with_published_syllabus(
    conn: psycopg.Connection[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Active papers of active exams that have a published syllabus."""
    return conn.execute(
        """SELECT p.id::text AS paper_id, s.id::text AS syllabus_id, e.code || '/' || p.code AS code
             FROM exam_papers p JOIN exams e ON e.id = p.exam_id
             JOIN syllabi s ON s.exam_paper_id = p.id AND s.status = 'PUBLISHED'
            WHERE p.is_active AND e.is_active ORDER BY e.sort_order, p.sort_order"""
    ).fetchall()


def syllabus_candidates(
    conn: psycopg.Connection[dict[str, Any]],
    syllabus_id: str,
    exclude_since_days: int,
    paper_id: str,
    as_of: datetime,
) -> list[dict[str, Any]]:
    """Published questions in a syllabus (any subject), with their syllabus topic and weight,
    excluding questions used in this paper's daily quizzes recently."""
    return conn.execute(
        """
        SELECT DISTINCT ON (q.id) q.id::text AS question_id, q.difficulty::text AS difficulty,
               st.id::text AS syllabus_topic_id, st.weight::float8 AS weight
          FROM syllabus_subjects ss
          JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
          JOIN topics root ON root.id = st.topic_id
          JOIN topics t ON t.id = root.id
                        OR (st.include_descendants AND t.path LIKE root.path || '/%%')
          JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
          JOIN questions q ON q.id = qt.question_id
         WHERE ss.syllabus_id = %(syllabus)s AND q.status = 'PUBLISHED'
           AND q.difficulty <= st.max_difficulty
           AND (q.valid_until IS NULL OR q.valid_until > %(as_of)s)
           AND NOT EXISTS (
             SELECT 1 FROM quiz_questions qq JOIN quizzes z ON z.id = qq.quiz_id
              WHERE qq.question_id = q.id AND z.kind = 'DAILY' AND z.exam_paper_id = %(paper)s
                AND z.available_from > %(as_of)s - make_interval(days => %(days)s))
         ORDER BY q.id, length(root.path) DESC
        """,
        {"syllabus": syllabus_id, "paper": paper_id, "days": exclude_since_days, "as_of": as_of},
    ).fetchall()
