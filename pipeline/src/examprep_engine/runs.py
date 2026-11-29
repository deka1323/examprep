"""Runs a unit of engine work as a recorded pipeline run: creates the pipeline_runs row, records
every model call's tokens and cost (llm_usage), enforces the run budget and the daily and monthly
caps, and finishes the row with stats or the error. Scheduled runs go through the Message Batches
API at half price. The admin panel reads these rows."""

import logging
import traceback
from collections.abc import Callable
from typing import Any

from . import db
from .config import Settings, anthropic_client
from .generation import BudgetExceeded, Spend
from .llm import LLM, BatchLLM, ClaudeLLM
from .pricing import Usage

log = logging.getLogger(__name__)

LLMFactory = Callable[[Callable[[str, Usage], None]], LLM]


def claude_factory(settings: Settings, *, batch: bool = False) -> LLMFactory:
    """Claude directly, or through the Message Batches API (half price, for work that can wait)."""
    client = anthropic_client(settings)
    if not batch:
        return lambda on_usage: ClaudeLLM(settings.model, on_usage, client)

    def make(on_usage: Callable[[str, Usage], None]) -> LLM:
        return BatchLLM(
            settings.model,
            on_usage,
            interactive=ClaudeLLM(settings.model, on_usage, client),
            client=client,
            poll_s=settings.batch_poll_seconds,
            max_wait_s=settings.batch_max_wait_minutes * 60,
        )

    return make


def uses_batch(settings: Settings, trigger: str, batch: bool | None) -> bool:
    """Scheduled runs use batches (unless switched off); others only when asked."""
    if batch is not None:
        return batch
    return trigger == "schedule" and settings.batch_scheduled_runs


def spend_for_run(conn: Any, settings: Settings) -> Spend:
    """The run's own budget, plus what today's and this month's caps leave."""
    daily, monthly = db.engine_budget(conn, settings.daily_budget_usd, settings.monthly_budget_usd)
    return Spend(
        settings.run_budget_usd,
        left_today=daily - db.spend_since(conn, "day"),
        left_this_month=monthly - db.spend_since(conn, "month"),
    )


def run_recorded(
    settings: Settings,
    flow: str,
    trigger: str,
    parameters: dict[str, Any],
    work: Callable[[Any, LLM, str, Spend], dict[str, Any]],
    llm_factory: LLMFactory | None = None,
    batch: bool | None = None,
) -> str:
    """Executes `work(conn, llm, run_id, spend)` inside a recorded run; returns the run id."""
    with (
        db.connect(str(settings.database_url)) as conn,
        db.connect(str(settings.database_url)) as usage_conn,
    ):
        use_batch = uses_batch(settings, trigger, batch)
        run_id = db.create_run(conn, flow, trigger, {**parameters, "batch": use_batch})
        spend = spend_for_run(conn, settings)

        def on_usage(purpose: str, usage: Usage) -> None:
            spend.add(usage.cost_usd)
            # A separate connection, so usage is saved even if the work's transaction rolls back.
            db.record_usage(usage_conn, run_id, purpose, usage)

        llm = (llm_factory or claude_factory(settings, batch=use_batch))(on_usage)
        try:
            stats = work(conn, llm, run_id, spend)
        except BudgetExceeded as stop:
            conn.commit()
            db.finish_run(
                conn,
                run_id,
                status="SUCCEEDED",
                stats={"stoppedBy": str(stop)},
                cost_usd=spend.total,
            )
        except Exception as error:
            conn.rollback()
            log.exception("run %s failed", run_id)
            db.finish_run(
                conn,
                run_id,
                status="FAILED",
                stats={},
                cost_usd=spend.total,
                error="".join(traceback.format_exception_only(error)).strip()[:2000],
            )
            raise
        else:
            db.finish_run(conn, run_id, status="SUCCEEDED", stats=stats, cost_usd=spend.total)
        return run_id
