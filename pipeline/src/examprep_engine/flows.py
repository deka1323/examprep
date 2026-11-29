"""Prefect flows: the schedulable entry points. Each one is a recorded run (runs.py), so the
admin panel shows its history and cost whether it ran on a schedule, from the CLI, or from a
manual trigger in the Prefect UI."""

from typing import Any

from prefect import flow, get_run_logger

from . import db
from .bank_embeddings import embed_questions
from .browser import BrowserFetcher, BrowserSession
from .calibration import calibrate
from .config import get_settings, make_embedder, make_storage
from .current_affairs import assemble_daily_quiz, questions_from_fresh_facts
from .daily_quiz import build_daily_quizzes
from .encouragement import write_encouragement
from .facts import extract_facts
from .fetch import Fetcher
from .generation import Spend, generate_for_target
from .llm import LLM
from .monitor import monitor_sources
from .notices import extract_notices
from .pyq import import_pyqs
from .reference import import_references
from .runs import run_recorded


@flow(name="generate-for-target", log_prints=True)
def generate_for_target_flow(
    target_id: str, count: int = 10, trigger: str = "manual", batch: bool | None = None
) -> str:
    """Generates up to `count` drafts for one generation target."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        target = db.load_target(conn, target_id)
        if target is None:
            raise ValueError(f"generation target {target_id} not found")
        stats = generate_for_target(
            conn,
            llm,
            settings,
            run_id=run_id,
            target=target,
            count=count,
            spend=spend,
            embedder=make_embedder(settings),
        )
        return {"target": target.topic_path, "difficulty": target.difficulty, **stats.as_json()}

    return run_recorded(
        settings,
        "generate-for-target",
        trigger,
        {"targetId": target_id, "count": count},
        work,
        batch=batch,
    )


@flow(name="fill-gaps", log_prints=True)
def fill_gaps_flow(
    max_targets: int = 10,
    per_target: int = 10,
    trigger: str = "schedule",
    batch: bool | None = None,
) -> str:
    """Daily job: works through the targets furthest below their count, highest priority first,
    until the run budget is spent."""
    settings = get_settings()
    logger = get_run_logger()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        results = []
        embedder = make_embedder(settings)
        for target in db.targets_with_gaps(conn, max_targets):
            count = min(per_target, target.gap)
            logger.info(
                "target %s %s: gap %d, generating %d",
                target.topic_path,
                target.difficulty,
                target.gap,
                count,
            )
            stats = generate_for_target(
                conn,
                llm,
                settings,
                run_id=run_id,
                target=target,
                count=count,
                spend=spend,
                embedder=embedder,
            )
            results.append(
                {"target": target.topic_path, "difficulty": target.difficulty, **stats.as_json()}
            )
        return {"targets": results}

    return run_recorded(
        settings,
        "fill-gaps",
        trigger,
        {"maxTargets": max_targets, "perTarget": per_target},
        work,
        batch=batch,
    )


@flow(name="watch-sources", log_prints=True)
def watch_sources_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Daily (or more often): check every due source for new documents, then read the new ones:
    official notices become exam-date proposals, trusted texts become unverified facts."""
    settings = get_settings()
    storage = make_storage(settings)

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        fetcher = Fetcher()
        with BrowserSession(settings.browser_ws_endpoint) as session:
            monitored = monitor_sources(
                conn,
                fetcher,
                storage,
                run_id=run_id,
                max_new_links=settings.max_new_links_per_source,
                browser=lambda: BrowserFetcher(fetcher, session.browser()),
            )
        budget = settings.max_documents_per_run
        spend.ensure_room()
        notices = extract_notices(conn, llm, storage, settings, limit=budget)
        spend.ensure_room()
        facts = extract_facts(
            conn, llm, storage, settings, limit=max(budget - notices.documents_read, 0)
        )
        return {
            "monitor": monitored.as_json(),
            "notices": notices.as_json(),
            "facts": facts.as_json(),
        }

    return run_recorded(settings, "watch-sources", trigger, {}, work, batch=batch)


@flow(name="calibrate-questions", log_prints=True)
def calibrate_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Nightly: question statistics from real answers, difficulty calibration, and suspension of
    questions that look wrong (statistics or student reports). No model calls."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return calibrate(conn, settings).as_json()

    return run_recorded(settings, "calibrate-questions", trigger, {}, work, batch=batch)


@flow(name="current-affairs", log_prints=True)
def current_affairs_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Morning: questions from this week's verified current-affairs facts (as drafts), then
    today's current-affairs quiz from recently approved questions."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        stats = questions_from_fresh_facts(
            conn, llm, settings, run_id=run_id, spend=spend, embedder=make_embedder(settings)
        )
        stats.quiz = assemble_daily_quiz(conn)
        return stats.as_json()

    return run_recorded(settings, "current-affairs", trigger, {}, work, batch=batch)


@flow(name="write-encouragement", log_prints=True)
def encouragement_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Weekly: new tips, motivation and reminders (Assamese + English) for review."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return write_encouragement(conn, llm, settings, spend=spend).as_json()

    return run_recorded(settings, "write-encouragement", trigger, {}, work, batch=batch)


@flow(name="daily-quizzes", log_prints=True)
def daily_quizzes_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Early morning: today's daily quiz for every active paper with a published syllabus."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return build_daily_quizzes(conn).as_json()

    return run_recorded(settings, "daily-quizzes", trigger, {}, work, batch=batch)


@flow(name="import-pyqs", log_prints=True)
def import_pyqs_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Imports previous-year papers queued in the admin (no model calls when nothing waits)."""
    settings = get_settings()
    storage = make_storage(settings)

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return import_pyqs(
            conn,
            llm,
            Fetcher(),
            storage,
            settings,
            run_id=run_id,
            spend=spend,
            embedder=make_embedder(settings),
        ).as_json()

    return run_recorded(settings, "import-pyqs", trigger, {}, work, batch=batch)


@flow(name="import-references", log_prints=True)
def import_references_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Imports collections queued in the Reference library (no model calls when nothing waits)."""
    settings = get_settings()
    storage = make_storage(settings)

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return import_references(
            conn,
            llm,
            Fetcher(),
            storage,
            settings,
            run_id=run_id,
            spend=spend,
            embedder=make_embedder(settings),
        ).as_json()

    return run_recorded(settings, "import-references", trigger, {}, work, batch=batch)


@flow(name="embed-questions", log_prints=True)
def embed_questions_flow(trigger: str = "schedule", batch: bool | None = None) -> str:
    """Hourly: embeddings for live questions that have none from the current model, so the
    near-duplicate search sees the whole bank. No Claude calls."""
    settings = get_settings()

    def work(conn: Any, llm: LLM, run_id: str, spend: Spend) -> dict[str, Any]:
        return embed_questions(conn, make_embedder(settings), settings.embed_batch_limit)

    return run_recorded(settings, "embed-questions", trigger, {}, work, batch=batch)
