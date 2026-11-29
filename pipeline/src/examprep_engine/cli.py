"""Command line: `examprep-engine generate --target <id>` / `examprep-engine fill-gaps`."""

import argparse
import logging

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


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    parser = argparse.ArgumentParser(prog="examprep-engine")
    parser.add_argument(
        "--batch",
        action="store_true",
        help="use the Message Batches API: half the price, but each model call can take minutes",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    generate = commands.add_parser("generate", help="generate drafts for one generation target")
    generate.add_argument("--target", required=True, help="generation_targets.id")
    generate.add_argument("--count", type=int, default=10)

    fill = commands.add_parser("fill-gaps", help="generate for the targets with the biggest gaps")
    fill.add_argument("--max-targets", type=int, default=10)
    fill.add_argument("--per-target", type=int, default=10)

    commands.add_parser("watch-sources", help="check sources, propose exam dates, extract facts")
    commands.add_parser("calibrate", help="question statistics, difficulty, suspensions")
    commands.add_parser("current-affairs", help="questions from fresh facts + today's quiz")
    commands.add_parser("write-encouragement", help="new tips, motivation and reminders")
    commands.add_parser("daily-quizzes", help="today's daily quiz for every active paper")
    commands.add_parser("import-pyqs", help="import queued previous-year papers")
    commands.add_parser("import-references", help="import queued reference-library collections")
    commands.add_parser("embed-questions", help="embeddings for questions that have none")

    args = parser.parse_args()
    if args.command == "generate":
        run_id = generate_for_target_flow(
            args.target, args.count, trigger="cli", batch=args.batch or None
        )
    elif args.command == "fill-gaps":
        run_id = fill_gaps_flow(
            args.max_targets, args.per_target, trigger="cli", batch=args.batch or None
        )
    elif args.command == "watch-sources":
        run_id = watch_sources_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "calibrate":
        run_id = calibrate_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "current-affairs":
        run_id = current_affairs_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "write-encouragement":
        run_id = encouragement_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "daily-quizzes":
        run_id = daily_quizzes_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "embed-questions":
        run_id = embed_questions_flow(trigger="cli", batch=args.batch or None)
    elif args.command == "import-references":
        run_id = import_references_flow(trigger="cli", batch=args.batch or None)
    else:
        run_id = import_pyqs_flow(trigger="cli", batch=args.batch or None)
    print(f"run {run_id} finished")


if __name__ == "__main__":
    main()
