"""Production entry point: registers the engine's jobs with the Prefect server and runs them.

    python -m examprep_engine.serve

- watch-sources and fill-gaps run on IST cron schedules when ENGINE_SCHEDULES=true (production);
  otherwise their schedules are registered inactive, so a qa engine never spends on its own.
- generate-for-target has no schedule: it is started by hand (Prefect UI) for one target.
- Each job runs at most once at a time (concurrency limit 1).
"""

import logging
from typing import Any

from prefect import serve
from prefect.deployments.runner import RunnerDeployment
from prefect.schedules import Cron

from .config import get_settings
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


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    settings = get_settings()
    active = settings.engine_schedules
    zone = settings.schedule_timezone
    logging.getLogger(__name__).info("engine starting; schedules %s", "on" if active else "off")
    serve(
        _deployment(
            watch_sources_flow.to_deployment(
                name="scheduled",
                schedules=[Cron(settings.watch_sources_cron, timezone=zone, active=active)],
                concurrency_limit=1,
                parameters={"trigger": "schedule"},
            )
        ),
        _deployment(
            fill_gaps_flow.to_deployment(
                name="scheduled",
                schedules=[Cron(settings.fill_gaps_cron, timezone=zone, active=active)],
                concurrency_limit=1,
                parameters={"trigger": "schedule"},
            )
        ),
        *[
            _deployment(
                made.to_deployment(
                    name="scheduled",
                    schedules=[Cron(cron, timezone=zone, active=active)],
                    concurrency_limit=1,
                    parameters={"trigger": "schedule"},
                )
            )
            for made, cron in (
                (calibrate_flow, settings.calibrate_cron),
                (current_affairs_flow, settings.current_affairs_cron),
                (encouragement_flow, settings.encouragement_cron),
                (daily_quizzes_flow, settings.daily_quizzes_cron),
                (import_pyqs_flow, settings.import_pyqs_cron),
                (import_references_flow, settings.import_references_cron),
                (embed_questions_flow, settings.embed_questions_cron),
            )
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


if __name__ == "__main__":
    main()
