"""The admin panel's control over the engine's jobs.

Prefect stays the scheduler; the admin decides what it schedules:

- Schedules live in app_config ("engine.jobs"): per job, whether it runs on its schedule or only
  when started by hand, and its cron (India time). Jobs without an entry use the defaults in
  config.py. The engine keeps each Prefect deployment's schedule in step with them.
- "Run now" requests are rows in engine_job_requests. The engine starts each one through its
  Prefect deployment (trigger "admin"), so the run is recorded and limited like any other.
- ENGINE_SCHEDULES stays the server's master switch: when it is off (qa, a laptop), nothing runs
  on a schedule whatever the admin chose, but "run now" still works.
- The engine reports itself in app_config ("engine.status") so the admin can show whether it is
  running and whether schedules are allowed on this server.

`tick` does one pass; `control_loop` repeats it every half minute next to Prefect's runner.
"""

import logging
import threading
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID

import psycopg
from prefect.client.schemas.schedules import CronSchedule
from psycopg.types.json import Jsonb

from . import db
from .config import Settings

log = logging.getLogger(__name__)

JOBS_KEY = "engine.jobs"
STATUS_KEY = "engine.status"
#: Every job the admin can schedule or start, with the setting holding its default schedule.
#: The job's name is its Prefect flow name, its deployment is "<job>/scheduled", and its runs are
#: recorded under the same name. Keep in step with ENGINE_JOBS in apps/api/src/admin/engine-jobs.ts.
SCHEDULED_JOBS: dict[str, str] = {
    "fill-gaps": "fill_gaps_cron",
    "watch-sources": "watch_sources_cron",
    "current-affairs": "current_affairs_cron",
    "daily-quizzes": "daily_quizzes_cron",
    "import-pyqs": "import_pyqs_cron",
    "import-references": "import_references_cron",
    "embed-questions": "embed_questions_cron",
    "calibrate-questions": "calibrate_cron",
    "write-encouragement": "encouragement_cron",
}
DEPLOYMENT = "scheduled"
#: Parameters a "run now" request may pass to a job; anything else is ignored.
REQUEST_PARAMETERS = {"batch"}


@dataclass(frozen=True)
class JobSchedule:
    scheduled: bool
    cron: str


@dataclass(frozen=True)
class JobRequest:
    id: str
    job: str
    parameters: dict[str, Any]


class PrefectClient(Protocol):
    """The part of Prefect's sync client the control loop uses."""

    def read_deployment_by_name(self, name: str) -> Any: ...
    def read_deployment_schedules(self, deployment_id: UUID) -> list[Any]: ...
    def update_deployment_schedule(
        self,
        deployment_id: UUID,
        schedule_id: UUID,
        active: bool | None = None,
        schedule: Any = None,
    ) -> None: ...
    def create_flow_run_from_deployment(
        self, deployment_id: UUID, *, parameters: dict[str, Any] | None = None
    ) -> Any: ...


def valid_cron(cron: str, timezone: str) -> bool:
    try:
        CronSchedule(cron=cron, timezone=timezone)
    except ValueError:
        return False
    return True


def default_schedules(settings: Settings) -> dict[str, str]:
    return {job: str(getattr(settings, attr)) for job, attr in SCHEDULED_JOBS.items()}


def job_schedules(
    conn: psycopg.Connection[dict[str, Any]], settings: Settings
) -> dict[str, JobSchedule]:
    """What the admin chose for each job, over the defaults. A saved cron that doesn't parse
    falls back to the default rather than stopping the job."""
    defaults = default_schedules(settings)
    row = conn.execute("SELECT value FROM app_config WHERE key = %s", (JOBS_KEY,)).fetchone()
    saved = row["value"] if row and isinstance(row["value"], dict) else {}
    schedules = {}
    for job, default in defaults.items():
        raw = saved.get(job)
        entry: dict[str, Any] = raw if isinstance(raw, dict) else {}
        saved_cron = entry.get("cron")
        cron = saved_cron if isinstance(saved_cron, str) else default
        if not valid_cron(cron, settings.schedule_timezone):
            log.warning(
                "job %s: saved schedule %r is not a valid cron; using %s", job, cron, default
            )
            cron = default
        schedules[job] = JobSchedule(scheduled=entry.get("scheduled", True) is not False, cron=cron)
    return schedules


def sync_schedules(
    client: PrefectClient,
    schedules: dict[str, JobSchedule],
    *,
    schedules_allowed: bool,
    timezone: str,
) -> list[str]:
    """Brings each deployment's schedule in line with the admin's choice; returns the jobs it
    changed. A job whose deployment isn't registered yet is skipped until the next pass."""
    changed = []
    for job, wanted in schedules.items():
        try:
            deployment = client.read_deployment_by_name(f"{job}/{DEPLOYMENT}")
        except Exception as error:
            # Not registered yet (the runner is still starting): the next pass catches up.
            log.debug("job %s: no deployment yet (%s)", job, error)
            continue
        current = client.read_deployment_schedules(deployment.id)
        if not current:
            continue
        schedule = current[0]
        active = schedules_allowed and wanted.scheduled
        if (
            schedule.active == active
            and getattr(schedule.schedule, "cron", None) == wanted.cron
            and getattr(schedule.schedule, "timezone", None) == timezone
        ):
            continue
        client.update_deployment_schedule(
            deployment.id,
            schedule.id,
            active=active,
            schedule=CronSchedule(cron=wanted.cron, timezone=timezone),
        )
        changed.append(job)
    return changed


def claim_requests(conn: psycopg.Connection[dict[str, Any]], limit: int = 10) -> list[JobRequest]:
    """Pending "run now" requests, marked started so no other engine instance takes them."""
    rows = conn.execute(
        """UPDATE engine_job_requests SET status = 'STARTED', started_at = now()
            WHERE id IN (SELECT id FROM engine_job_requests WHERE status = 'PENDING'
                          ORDER BY created_at LIMIT %s FOR UPDATE SKIP LOCKED)
        RETURNING id::text, job, parameters, created_at""",
        (limit,),
    ).fetchall()
    rows.sort(key=lambda row: row["created_at"])
    return [
        JobRequest(
            row["id"], row["job"], row["parameters"] if isinstance(row["parameters"], dict) else {}
        )
        for row in rows
    ]


def start_request(
    client: PrefectClient, conn: psycopg.Connection[dict[str, Any]], request: JobRequest
) -> None:
    """Starts the job through its deployment, or records why it couldn't."""
    if request.job not in SCHEDULED_JOBS:
        _fail(conn, request, f"unknown job {request.job!r}")
        return
    parameters: dict[str, Any] = {
        key: value for key, value in request.parameters.items() if key in REQUEST_PARAMETERS
    }
    try:
        deployment = client.read_deployment_by_name(f"{request.job}/{DEPLOYMENT}")
    except Exception as error:
        # Not registered yet (the engine is still starting): leave it for the next pass.
        log.info("request %s: %s isn't registered yet (%s)", request.id, request.job, error)
        _release(conn, request)
        return
    try:
        run = client.create_flow_run_from_deployment(
            deployment.id, parameters={**parameters, "trigger": "admin"}
        )
    except Exception as error:  # recorded for the admin; the loop carries on
        _fail(conn, request, f"{type(error).__name__}: {error}"[:1000])
        return
    conn.execute(
        "UPDATE engine_job_requests SET prefect_run_id = %s WHERE id = %s",
        (str(run.id), request.id),
    )


def _release(conn: psycopg.Connection[dict[str, Any]], request: JobRequest) -> None:
    conn.execute(
        "UPDATE engine_job_requests SET status = 'PENDING', started_at = NULL WHERE id = %s",
        (request.id,),
    )


def _fail(conn: psycopg.Connection[dict[str, Any]], request: JobRequest, error: str) -> None:
    log.warning("run-now request %s (%s) failed: %s", request.id, request.job, error)
    conn.execute(
        "UPDATE engine_job_requests SET status = 'FAILED', error = %s WHERE id = %s",
        (error, request.id),
    )


def write_status(conn: psycopg.Connection[dict[str, Any]], settings: Settings) -> None:
    value = {
        "seenAt": datetime.now(UTC).isoformat(),
        "schedulesAllowed": settings.engine_schedules,
        "timezone": settings.schedule_timezone,
        "defaults": default_schedules(settings),
    }
    conn.execute(
        """INSERT INTO app_config (key, value, description, updated_at)
           VALUES (%s, %s, 'Written by the content engine: when it last checked in', now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
        (STATUS_KEY, Jsonb(value)),
    )


def tick(client: PrefectClient, settings: Settings) -> None:
    with db.connect(str(settings.database_url)) as conn:
        schedules = job_schedules(conn, settings)
        changed = sync_schedules(
            client,
            schedules,
            schedules_allowed=settings.engine_schedules,
            timezone=settings.schedule_timezone,
        )
        if changed:
            log.info("schedules updated from the admin: %s", ", ".join(changed))
        for request in claim_requests(conn):
            start_request(client, conn, request)
            log.info("started %s for an admin request", request.job)
        write_status(conn, settings)
        conn.commit()


def control_loop(
    settings: Settings,
    stop: threading.Event,
    interval_s: float = 30.0,
    start_delay_s: float = 20.0,
) -> None:
    """Runs `tick` every `interval_s` until `stop` is set. A failed pass is logged and retried.

    The first pass waits `start_delay_s`, so Prefect's runner has registered the deployments
    (and, without PREFECT_API_URL on a laptop, started its local server) before the loop
    talks to Prefect."""
    from prefect import get_client

    if stop.wait(start_delay_s):
        return
    while not stop.is_set():
        try:
            with get_client(sync_client=True) as client:
                tick(client, settings)
        except Exception:  # keep the loop alive; the next pass retries
            log.exception("engine control pass failed")
        stop.wait(interval_s)
