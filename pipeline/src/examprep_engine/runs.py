"""Runs a unit of engine work as a recorded pipeline run: creates the pipeline_runs row, records
every model call's tokens and cost (llm_usage), enforces the run budget, and finishes the row
with stats or the error. The admin panel reads these rows."""

import logging
import traceback
from collections.abc import Callable
from typing import Any

from . import db
from .config import Settings
from .generation import BudgetExceeded, Spend
from .llm import LLM, ClaudeLLM
from .pricing import Usage

log = logging.getLogger(__name__)

LLMFactory = Callable[[Callable[[str, Usage], None]], LLM]


def claude_factory(settings: Settings) -> LLMFactory:
    return lambda on_usage: ClaudeLLM(settings.model, on_usage)


def run_recorded(
    settings: Settings,
    flow: str,
    trigger: str,
    parameters: dict[str, Any],
    work: Callable[[Any, LLM, str, Spend], dict[str, Any]],
    llm_factory: LLMFactory | None = None,
) -> str:
    """Executes `work(conn, llm, run_id, spend)` inside a recorded run; returns the run id."""
    with (
        db.connect(str(settings.database_url)) as conn,
        db.connect(str(settings.database_url)) as usage_conn,
    ):
        run_id = db.create_run(conn, flow, trigger, parameters)
        spend = Spend(settings.run_budget_usd)

        def on_usage(purpose: str, usage: Usage) -> None:
            spend.add(usage.cost_usd)
            # A separate connection, so usage is saved even if the work's transaction rolls back.
            db.record_usage(usage_conn, run_id, purpose, usage)

        llm = (llm_factory or claude_factory(settings))(on_usage)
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
