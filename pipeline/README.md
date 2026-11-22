# Content engine

Python service that writes questions and checks them before a person ever sees them. It writes **drafts** only; questions reach students when a reviewer approves them in the admin panel (the API promotes the draft).

## What a run does

For one generation target (topic × difficulty × count, set in the admin panel):

1. **Generate.** Claude (`claude-opus-5-5`, effort `high`, structured output) writes a small batch:
   - English and Assamese versions of each question
   - the key and a worked explanation
   - for maths and reasoning, a short verification program
2. **Gate checks.** A failure rejects the draft automatically:
   - **Contract:** the draft matches `packages/shared/contracts/question-draft.schema.json`, the same schema the API enforces.
   - **Facts:** GK and current-affairs questions must be built from, and cite, verified entries in `fact_entries`. With no facts for a topic, nothing is generated: no questions from model memory.
   - **Duplicate:** same content hash as a published question or another draft in the batch. The hash matches the API's, pinned by a shared test vector.
3. **Independent checks**, which feed the confidence score:
   - **Blind solve:** a separate call (effort `medium`) answers the questions without seeing the keys.
   - **Computed answer:** the verification program runs in a sandbox and must produce the keyed option. The sandbox has an AST allow-list, an isolated interpreter, an empty environment, CPU/memory/file/process limits and a timeout.
4. **Write drafts** with every check's result and a confidence score:
   - A blind-solve disagreement that nothing else vouches for becomes `REJECTED_AUTO`, since it's most likely a wrong key. It stays visible in the admin's _Auto-rejected_ tab.
   - Everything else becomes `NEEDS_REVIEW`.

Every run is recorded in `pipeline_runs` and every model call in `llm_usage`, with tokens and cost. A run stops cleanly at its budget (`RUN_BUDGET_USD`). Refusals fall back server-side (`fallbacks: "default"`), and the system prompts are prompt-cached.

## Running it

Requires Python 3.13 via [uv](https://docs.astral.sh/uv/), the local database (`pnpm services:up` and `pnpm db:deploy` at the repository root), and Claude API credentials (`ANTHROPIC_API_KEY`, or a profile from `ant auth login`).

```bash
cd pipeline
uv sync
cp .env.example .env
```

```bash
uv run examprep-engine fill-gaps --max-targets 5 --per-target 5
```

```bash
uv run examprep-engine generate --target <generation_targets.id> --count 10
```

The same entry points are Prefect flows (`examprep_engine.flows`): `fill-gaps` is the daily scheduled job, and `generate-for-target` can be triggered by hand. Scheduling them on a Prefect server comes with the production deployment of the engine.

## Development

```bash
uv run ruff check src tests && uv run ruff format --check src tests
```

```bash
uv run mypy
```

```bash
uv run pytest
```

The tests use a scripted fake in place of Claude, so they never call the API or spend money. The database tests use their own `examprep_engine_test` database, rebuilt from the Prisma migrations; they refuse any database not named `*_test`.

## Settings

| Variable                             | Default           | Meaning                                |
| ------------------------------------ | ----------------- | -------------------------------------- |
| `DATABASE_URL`                       | (required)        | Postgres, the same database as the API |
| `MODEL`                              | `claude-opus-5-5` | Model for generation and checks        |
| `GENERATION_EFFORT` / `CHECK_EFFORT` | `high` / `medium` | Effort per call type                   |
| `BATCH_SIZE`                         | `5`               | Questions per generation call          |
| `RUN_BUDGET_USD`                     | `5.0`             | Spend limit per run                    |
| `SANDBOX_TIMEOUT_S`                  | `3.0`             | Time limit for verification programs   |
