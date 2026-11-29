"""Settings, read once from the environment (and pipeline/.env in development)."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

import anthropic
from pydantic import Field, PostgresDsn, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from .embeddings import Embedder, VoyageEmbedder
from .llm import Effort
from .storage import LocalStorage, S3Storage, Storage

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: PostgresDsn
    #: Read from .env like everything else. The Anthropic client only looks in the process
    #: environment, so the key is handed to it explicitly (see `anthropic_client`).
    anthropic_api_key: SecretStr | None = None
    #: Claude model for generation and checks. The engine's quality comes from this model, so it
    #: is the most capable default; change it only with a measured reason.
    model: str = "claude-opus-5-5"
    #: Effort for writing questions (quality-sensitive) and for the independent checks.
    generation_effort: Effort = "high"
    check_effort: Effort = "medium"
    #: Questions requested per model call; small batches keep each question's quality up.
    batch_size: int = Field(default=5, ge=1, le=10)
    #: Hard stop for one run, in US dollars, checked between model calls.
    run_budget_usd: float = Field(default=5.0, gt=0)
    #: Caps across all runs, in US dollars (India time days and months). The admin can change
    #: them (app_config "engine.budget"); these apply until it does. Keep in step with
    #: DEFAULT_ENGINE_BUDGET in apps/api/src/admin/engine-budget.ts.
    daily_budget_usd: float = Field(default=20.0, gt=0)
    monthly_budget_usd: float = Field(default=300.0, gt=0)
    #: Scheduled runs use the Message Batches API (half price, slower). Runs started by hand are
    #: direct unless asked (`examprep-engine --batch ...`).
    batch_scheduled_runs: bool = True
    batch_poll_seconds: float = Field(default=15.0, gt=0)
    batch_max_wait_minutes: int = Field(default=360, gt=0)
    #: The question-draft contract shared with the API (exported from packages/shared).
    contract_path: Path = REPO_ROOT / "packages/shared/contracts/question-draft.schema.json"
    #: Seconds a verification program may run.
    sandbox_timeout_s: float = 3.0

    #: Where fetched documents are stored: "local" (development) or "s3" (Cloudflare R2).
    storage_backend: Literal["local", "s3"] = "local"
    local_storage_dir: Path = REPO_ROOT / "pipeline/.data/objects"
    s3_endpoint: str | None = None
    s3_region: str = "auto"
    s3_bucket: str | None = None
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = None
    #: New linked documents (PDF notices) fetched per source per run.
    max_new_links_per_source: int = Field(default=5, ge=0, le=50)
    #: Documents read by the model per run (notices and fact sources together).
    max_documents_per_run: int = Field(default=20, ge=0, le=200)

    #: Calibration: answers a question needs before its difficulty is re-labelled from real
    #: results, and before its statistics can suspend it.
    calibration_min_attempts: int = Field(default=30, ge=5)
    #: Suspend when strong students miss a question more often than weak ones (point-biserial
    #: correlation below this): the classic sign of a wrong answer key.
    suspend_point_biserial: float = -0.1
    #: Suspend when this many students have open reports on a question.
    suspend_open_reports: int = Field(default=3, ge=1)

    #: Near-duplicate search. "voyage" needs VOYAGE_API_KEY; without a key the check is shown
    #: as "not run" on every draft (never silently skipped). "none" turns it off on purpose.
    embedding_provider: Literal["voyage", "none"] = "voyage"
    voyage_api_key: SecretStr | None = None
    #: Changing the model makes the embed-questions job re-embed the whole bank.
    embedding_model: str = "voyage-4"
    #: Cosine similarity at or above which a new question counts as a reworded duplicate.
    near_duplicate_similarity: float = Field(default=0.92, gt=0.5, le=1.0)
    #: Questions embedded per embed-questions run.
    embed_batch_limit: int = Field(default=2000, ge=1)

    #: Browser for sources marked "needs browser": a `playwright run-server` WebSocket address
    #: (production, a separate container), or empty to launch Chromium locally (development:
    #: `uv run playwright install chromium`).
    browser_ws_endpoint: str | None = None

    #: Scheduled runs (production). Off by default so a qa or development engine never spends
    #: money on its own; the jobs can still be started by hand from Prefect or the CLI.
    engine_schedules: bool = False
    #: IST cron schedules. Watching is light (fetching + a few model calls); generation is the
    #: heavy job, so it runs in the night window agreed for the shared server (docs/PLAN.md §5).
    watch_sources_cron: str = "0 6,12,18 * * *"
    fill_gaps_cron: str = "15 1 * * *"
    calibrate_cron: str = "30 0 * * *"
    current_affairs_cron: str = "0 7 * * *"
    encouragement_cron: str = "30 5 * * 0"
    daily_quizzes_cron: str = "0 5 * * *"
    import_pyqs_cron: str = "*/30 * * * *"
    import_references_cron: str = "15,45 * * * *"
    embed_questions_cron: str = "20 * * * *"
    schedule_timezone: str = "Asia/Kolkata"


def make_embedder(settings: "Settings") -> Embedder | None:
    if settings.embedding_provider == "none" or settings.voyage_api_key is None:
        return None
    return VoyageEmbedder(settings.voyage_api_key.get_secret_value(), settings.embedding_model)


def make_storage(settings: "Settings") -> "Storage":
    if settings.storage_backend == "local":
        return LocalStorage(settings.local_storage_dir)
    if not (settings.s3_endpoint and settings.s3_bucket):
        raise ValueError("S3_ENDPOINT and S3_BUCKET are required when STORAGE_BACKEND=s3")
    import boto3

    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key_id,
        aws_secret_access_key=settings.s3_secret_access_key,
    )
    return S3Storage(client, settings.s3_bucket)


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment


def anthropic_client(settings: Settings) -> anthropic.Anthropic:
    """The Anthropic client, with the key from settings (.env) when one is set; otherwise the
    client falls back to ANTHROPIC_API_KEY in the environment."""
    key = settings.anthropic_api_key
    return anthropic.Anthropic(api_key=key.get_secret_value() if key else None, max_retries=4)
