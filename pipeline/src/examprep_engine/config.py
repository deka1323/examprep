"""Settings, read once from the environment (and pipeline/.env in development)."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, PostgresDsn
from pydantic_settings import BaseSettings, SettingsConfigDict

from .llm import Effort

REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: PostgresDsn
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
    #: The question-draft contract shared with the API (exported from packages/shared).
    contract_path: Path = REPO_ROOT / "packages/shared/contracts/question-draft.schema.json"
    #: Seconds a verification program may run.
    sandbox_timeout_s: float = 3.0


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
