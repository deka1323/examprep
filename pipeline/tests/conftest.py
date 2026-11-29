import os
import subprocess
from urllib.parse import urlparse

import psycopg
import pytest

from examprep_engine.config import REPO_ROOT

DEFAULT_URL = "postgresql://app:app@localhost:5462/examprep_engine_test"


@pytest.fixture(scope="session")
def database_url() -> str:
    """A freshly migrated database for the engine's tests (its own, so it never collides with
    the API's integration tests). Refuses any database whose name does not end in _test."""
    url = os.environ.get("ENGINE_TEST_DATABASE_URL", DEFAULT_URL)
    name = urlparse(url).path.lstrip("/")
    if not name.endswith("_test"):
        raise RuntimeError(f'refusing to reset "{name}": tests only run on a *_test database')
    maintenance = url.rsplit("/", 1)[0] + "/postgres"
    with psycopg.connect(maintenance, autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone():
            conn.execute(f'CREATE DATABASE "{name}"')
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;")
    subprocess.run(
        ["pnpm", "exec", "prisma", "migrate", "deploy"],
        cwd=REPO_ROOT / "packages/db",
        env={**os.environ, "DATABASE_URL": url},
        check=True,
        capture_output=True,
    )
    return url


@pytest.fixture
def conn(database_url: str):
    with psycopg.connect(database_url) as connection:
        connection.execute(
            "TRUNCATE subjects, topics, generation_targets, questions, question_drafts, "
            "pipeline_runs, llm_usage, fact_entries, sources, source_documents, change_proposals, "
            "recruitment_bodies, exams, exam_papers, exam_cycles, exam_events, users, attempts, "
            "attempt_answers, quizzes, quiz_questions, content_items, question_reports, "
            "question_stats, outbox_events, audit_logs, syllabi, pyq_imports, reference_collections, app_config, engine_job_requests "
            "RESTART IDENTITY CASCADE"
        )
        connection.commit()
        yield connection


@pytest.fixture
def engine_conn(conn, database_url: str):
    """A connection configured like the engine's own (rows as dicts), after the reset above."""
    from examprep_engine import db

    with db.connect(database_url) as connection:
        yield connection
