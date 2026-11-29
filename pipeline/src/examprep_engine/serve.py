"""Production entry point: registers the engine's jobs with the Prefect server and runs them.

    python -m examprep_engine.serve

- Each job's schedule (or "only when started by hand") is set in the admin panel; the control
  loop (control.py) keeps Prefect in step with it and starts "run now" requests.
- ENGINE_SCHEDULES=true (production) lets schedules run; otherwise they are registered inactive,
  so a qa engine never spends on its own. "Run now" works either way.
- generate-for-target has no schedule: it is started by hand for one target.
- Each job runs at most once at a time (concurrency limit 1).
"""

import logging
import threading
from typing import Any

from prefect import serve
from prefect.deployments.runner import RunnerDeployment
from prefect.schedules import Cron

from . import db
from .config import get_settings
from .control import control_loop, job_schedules
from .flows import (
    calibrate_flow,
    current_affairs_flow,
    daily_quizzes_flow,
    embed_questions_flow,
    encouragement_flow,
    fill_gaps_flow,
    generate_for_target_flow,
    import_pyqs_flow,
    import_references_flow,
    watch_sources_flow,
)


def _deployment(made: Any) -> RunnerDeployment:
    """to_deployment() is sync/async-dual; called from sync code it returns the deployment."""
    assert isinstance(made, RunnerDeployment)
    return made


#: Job name (Prefect flow name) → flow, for every scheduled job.
FLOWS: dict[str, Any] = {
    "fill-gaps": fill_gaps_flow,
    "watch-sources": watch_sources_flow,
    "current-affairs": current_affairs_flow,
    "daily-quizzes": daily_quizzes_flow,
    "import-pyqs": import_pyqs_flow,
    "import-references": import_references_flow,
    "embed-questions": embed_questions_flow,
    "calibrate-questions": calibrate_flow,
    "write-encouragement": encouragement_flow,
}


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    settings = get_settings()
    zone = settings.schedule_timezone
    logging.getLogger(__name__).info(
        "engine starting; schedules %s", "on" if settings.engine_schedules else "off"
    )
    # Register with the admin's current choices; the control loop follows later changes.
    with db.connect(str(settings.database_url)) as conn:
        schedules = job_schedules(conn, settings)
    stop = threading.Event()
    threading.Thread(
        target=control_loop, args=(settings, stop), name="engine-control", daemon=True
    ).start()
    try:
        serve(
            *[
                _deployment(
                    flow.to_deployment(
                        name="scheduled",
                        schedules=[
                            Cron(
                                schedules[job].cron,
                                timezone=zone,
                                active=settings.engine_schedules and schedules[job].scheduled,
                            )
                        ],
                        concurrency_limit=1,
                        parameters={"trigger": "schedule"},
                    )
                )
                for job, flow in FLOWS.items()
            ],
            _deployment(
                generate_for_target_flow.to_deployment(
                    name="manual", concurrency_limit=1, parameters={"trigger": "prefect-ui"}
                )
            ),
            # Restarts (deploys) must not leave the schedules paused.
            pause_on_shutdown=False,
            limit=2,
        )
    finally:
        stop.set()


if __name__ == "__main__":
    main()
