"""Command line: `examprep-engine generate --target <id>` / `examprep-engine fill-gaps`."""

import argparse
import logging

from .flows import fill_gaps_flow, generate_for_target_flow, watch_sources_flow


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    parser = argparse.ArgumentParser(prog="examprep-engine")
    commands = parser.add_subparsers(dest="command", required=True)

    generate = commands.add_parser("generate", help="generate drafts for one generation target")
    generate.add_argument("--target", required=True, help="generation_targets.id")
    generate.add_argument("--count", type=int, default=10)

    fill = commands.add_parser("fill-gaps", help="generate for the targets with the biggest gaps")
    fill.add_argument("--max-targets", type=int, default=10)
    fill.add_argument("--per-target", type=int, default=10)

    commands.add_parser("watch-sources", help="check sources, propose exam dates, extract facts")

    args = parser.parse_args()
    if args.command == "generate":
        run_id = generate_for_target_flow(args.target, args.count, trigger="cli")
    elif args.command == "fill-gaps":
        run_id = fill_gaps_flow(args.max_targets, args.per_target, trigger="cli")
    else:
        run_id = watch_sources_flow(trigger="cli")
    print(f"run {run_id} finished")


if __name__ == "__main__":
    main()
