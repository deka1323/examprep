"""The admin's control over the engine's jobs: schedules kept in step with Prefect, and
"run now" requests started through each job's deployment."""

import uuid
from dataclasses import dataclass, field
from typing import Any

import pytest
from psycopg.types.json import Jsonb

from examprep_engine.config import Settings
from examprep_engine.control import (
    SCHEDULED_JOBS,
    JobSchedule,
    claim_requests,
    job_schedules,
    start_request,
    sync_schedules,
    write_status,
)

pytestmark = pytest.mark.db
SETTINGS = Settings(database_url="postgresql://x/y_test")
ZONE = "Asia/Kolkata"


@dataclass
class Cron:
    cron: str
    timezone: str


@dataclass
class Schedule:
    id: uuid.UUID
    active: bool
    schedule: Cron


@dataclass
class Deployment:
    id: uuid.UUID


@dataclass
class FakePrefect:
    """Deployments by name, each with one cron schedule, recording what the loop changes."""

    schedules: dict[str, Schedule]
    updates: list[tuple[str, bool | None, str]] = field(default_factory=list)
    runs: list[tuple[str, dict[str, Any] | None]] = field(default_factory=list)
    fail_runs: bool = False

    def __post_init__(self) -> None:
        self.ids = {name: uuid.uuid4() for name in self.schedules}
        self.names = {deployment_id: name for name, deployment_id in self.ids.items()}

    def read_deployment_by_name(self, name: str) -> Deployment:
        if name not in self.ids:
            raise LookupError(name)
        return Deployment(self.ids[name])

    def read_deployment_schedules(self, deployment_id: uuid.UUID) -> list[Schedule]:
        return [self.schedules[self.names[deployment_id]]]

    def update_deployment_schedule(self, deployment_id, schedule_id, active=None, schedule=None):
        name = self.names[deployment_id]
        self.updates.append((name, active, schedule.cron))
        self.schedules[name] = Schedule(schedule_id, active, Cron(schedule.cron, schedule.timezone))

    def create_flow_run_from_deployment(self, deployment_id, *, parameters=None):
        if self.fail_runs:
            raise RuntimeError("prefect is down")
        self.runs.append((self.names[deployment_id], parameters))
        return Deployment(uuid.uuid4())


def prefect_with(**jobs: tuple[bool, str]) -> FakePrefect:
    return FakePrefect(
        {
            f"{job.replace('_', '-')}/scheduled": Schedule(uuid.uuid4(), active, Cron(cron, ZONE))
            for job, (active, cron) in jobs.items()
        }
    )


def save_jobs(conn, value: Any) -> None:
    conn.execute(
        "INSERT INTO app_config (key, value, updated_at) VALUES ('engine.jobs', %s, now())",
        (Jsonb(value),),
    )
    conn.commit()


def test_schedules_default_to_the_settings_and_follow_the_admin(conn, engine_conn):
    defaults = job_schedules(engine_conn, SETTINGS)
    assert set(defaults) == set(SCHEDULED_JOBS)
    assert defaults["fill-gaps"] == JobSchedule(True, "15 1 * * *")

    save_jobs(
        conn,
        {
            "fill-gaps": {"scheduled": False, "cron": "0 3 * * *"},
            "watch-sources": {"scheduled": True, "cron": "not a cron"},
            "calibrate-questions": "garbage",
        },
    )
    chosen = job_schedules(engine_conn, SETTINGS)
    assert chosen["fill-gaps"] == JobSchedule(False, "0 3 * * *")
    # A schedule that doesn't parse falls back to the default rather than stopping the job.
    assert chosen["watch-sources"] == JobSchedule(True, "0 6,12,18 * * *")
    assert chosen["calibrate-questions"] == JobSchedule(True, "30 0 * * *")


def test_prefect_follows_the_admin_and_the_servers_master_switch():
    prefect = prefect_with(fill_gaps=(True, "15 1 * * *"), watch_sources=(True, "0 6 * * *"))
    wanted = {
        "fill-gaps": JobSchedule(False, "15 1 * * *"),  # switched to manual
        "watch-sources": JobSchedule(True, "0 6 * * *"),  # unchanged
        "daily-quizzes": JobSchedule(True, "0 5 * * *"),  # not registered yet: skipped
    }
    assert sync_schedules(prefect, wanted, schedules_allowed=True, timezone=ZONE) == ["fill-gaps"]
    assert prefect.updates == [("fill-gaps/scheduled", False, "15 1 * * *")]
    # Nothing changes on a second pass.
    assert sync_schedules(prefect, wanted, schedules_allowed=True, timezone=ZONE) == []

    # A new time is applied; with the master switch off every schedule is inactive.
    wanted["watch-sources"] = JobSchedule(True, "30 7 * * *")
    assert sync_schedules(prefect, wanted, schedules_allowed=False, timezone=ZONE) == [
        "watch-sources"
    ]
    assert prefect.updates[-1] == ("watch-sources/scheduled", False, "30 7 * * *")


def test_run_now_requests_start_through_the_deployment_once(conn, engine_conn):
    ids = [str(uuid.uuid4()) for _ in range(3)]
    for request_id, job, parameters in (
        (ids[0], "fill-gaps", {"batch": True, "max_targets": 99}),
        (ids[1], "no-such-job", None),
        (ids[2], "import-pyqs", None),
    ):
        conn.execute(
            "INSERT INTO engine_job_requests (id, job, parameters) VALUES (%s, %s, %s)",
            (request_id, job, Jsonb(parameters) if parameters else None),
        )
    conn.commit()
    prefect = prefect_with(fill_gaps=(True, "15 1 * * *"), import_pyqs=(True, "*/30 * * * *"))

    for request in claim_requests(engine_conn):
        start_request(prefect, engine_conn, request)
    engine_conn.commit()

    # Only known parameters pass through, and the run is marked as the admin's.
    assert prefect.runs == [
        ("fill-gaps/scheduled", {"batch": True, "trigger": "admin"}),
        ("import-pyqs/scheduled", {"trigger": "admin"}),
    ]
    rows = {
        job: (status, started, error)
        for job, status, started, error in conn.execute(
            "SELECT job, status::text, prefect_run_id IS NOT NULL, error FROM engine_job_requests"
        ).fetchall()
    }
    assert rows["fill-gaps"] == ("STARTED", True, None)
    assert rows["import-pyqs"] == ("STARTED", True, None)
    assert rows["no-such-job"] == ("FAILED", False, "unknown job 'no-such-job'")
    # Claimed requests are never started twice.
    assert claim_requests(engine_conn) == []


def test_a_request_prefect_refuses_is_recorded_as_failed(conn, engine_conn):
    conn.execute(
        "INSERT INTO engine_job_requests (id, job) VALUES (%s, 'fill-gaps')", (str(uuid.uuid4()),)
    )
    conn.commit()
    prefect = prefect_with(fill_gaps=(True, "15 1 * * *"))
    prefect.fail_runs = True
    for request in claim_requests(engine_conn):
        start_request(prefect, engine_conn, request)
    engine_conn.commit()
    assert conn.execute("SELECT status::text, error FROM engine_job_requests").fetchone() == (
        "FAILED",
        "RuntimeError: prefect is down",
    )


def test_the_engine_reports_itself_for_the_admin(conn, engine_conn):
    write_status(engine_conn, SETTINGS)
    write_status(engine_conn, SETTINGS)  # upserts
    engine_conn.commit()
    value = conn.execute("SELECT value FROM app_config WHERE key = 'engine.status'").fetchone()[0]
    assert value["schedulesAllowed"] is False
    assert value["timezone"] == ZONE
    assert value["defaults"]["fill-gaps"] == "15 1 * * *"
    assert value["seenAt"]


def test_a_request_for_a_job_not_registered_yet_waits_for_the_next_pass(conn, engine_conn):
    conn.execute(
        "INSERT INTO engine_job_requests (id, job) VALUES (%s, 'daily-quizzes')",
        (str(uuid.uuid4()),),
    )
    conn.commit()
    prefect = prefect_with(fill_gaps=(True, "15 1 * * *"))  # daily-quizzes not registered yet
    for request in claim_requests(engine_conn):
        start_request(prefect, engine_conn, request)
    engine_conn.commit()
    assert conn.execute("SELECT status::text, started_at FROM engine_job_requests").fetchone() == (
        "PENDING",
        None,
    )
    assert len(claim_requests(engine_conn)) == 1  # picked up again next time
