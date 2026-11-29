"""Batch API calls (half price, refusal fallback) and the daily and monthly spending caps."""

import json
import uuid
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest
from pydantic import BaseModel

from examprep_engine import db
from examprep_engine.config import Settings
from examprep_engine.generation import BudgetExceeded, Spend
from examprep_engine.llm import BatchError, BatchLLM, Document, LLMResult
from examprep_engine.pricing import Usage
from examprep_engine.runs import spend_for_run, uses_batch


class Answer(BaseModel):
    value: int


def message(stop_reason="end_turn", text='{"value": 7}'):
    usage = SimpleNamespace(
        input_tokens=1_000_000,
        output_tokens=0,
        cache_read_input_tokens=0,
        cache_creation_input_tokens=0,
    )
    content = [SimpleNamespace(type="text", text=text)] if text is not None else []
    return SimpleNamespace(
        model="claude-opus-5-5", usage=usage, stop_reason=stop_reason, content=content
    )


class FakeBatches:
    def __init__(self, result, polls=2):
        self.result = result
        self.polls = polls
        self.requests: list[Any] = []
        self.canceled: list[str] = []

    def create(self, *, requests):
        self.requests = requests
        return SimpleNamespace(id="batch_1", processing_status="in_progress")

    def retrieve(self, batch_id):
        self.polls -= 1
        return SimpleNamespace(
            id=batch_id, processing_status="ended" if self.polls <= 0 else "in_progress"
        )

    def results(self, batch_id):
        return iter([self.result])

    def cancel(self, batch_id):
        self.canceled.append(batch_id)


def client_with(batches):
    return SimpleNamespace(messages=SimpleNamespace(batches=batches))


def succeeded(msg):
    return SimpleNamespace(
        custom_id="request", result=SimpleNamespace(type="succeeded", message=msg)
    )


class Interactive:
    def __init__(self):
        self.calls = 0

    def parse(self, **kwargs):
        self.calls += 1
        return LLMResult(output=Answer(value=1), usage=Usage("claude-opus-5-5", 1, 1))


def make(batches, interactive=None, **kwargs):
    usages: list[Usage] = []
    sleeps: list[float] = []
    llm = BatchLLM(
        "claude-opus-5-5",
        lambda purpose, usage: usages.append(usage),
        interactive or Interactive(),
        client_with(batches),  # type: ignore[arg-type]
        sleep=sleeps.append,
        **kwargs,
    )
    return llm, usages, sleeps


def parse(llm):
    return llm.parse(
        purpose="t",
        system="Be exact.",
        user="Answer.",
        output_type=Answer,
        effort="medium",
        document=Document("text", "1. A question?", "Paper"),
    )


def test_a_batch_call_sends_the_schema_waits_and_costs_half():
    batches = FakeBatches(succeeded(message()))
    llm, usages, sleeps = make(batches, poll_s=10)

    result = parse(llm)

    assert result.output == Answer(value=7)
    (request,) = batches.requests
    params = request["params"]
    assert "fallbacks" not in params and "betas" not in params  # not allowed in batches
    assert params["output_config"]["effort"] == "medium"
    assert params["output_config"]["format"]["type"] == "json_schema"
    assert params["output_config"]["format"]["schema"]["properties"]["value"]["type"] == "integer"
    assert params["system"][0]["cache_control"] == {"type": "ephemeral"}
    document, question = params["messages"][0]["content"]
    assert document["cache_control"] == {"type": "ephemeral"} and question["text"] == "Answer."
    assert sleeps == [10, 15]  # backs off while waiting
    assert usages[0].is_batch and usages[0].cost_usd == Decimal(2)  # $4 per million, halved


def test_a_declined_request_is_asked_again_directly_where_fallbacks_apply():
    interactive = Interactive()
    llm, usages, _ = make(FakeBatches(succeeded(message("refusal", None))), interactive)

    assert parse(llm).output == Answer(value=1)
    assert interactive.calls == 1 and usages[0].is_batch  # the batch attempt is still billed


def test_failed_or_unfinished_batches_raise():
    errored = SimpleNamespace(
        custom_id="request", result=SimpleNamespace(type="errored", error="overloaded")
    )
    with pytest.raises(BatchError, match="errored"):
        parse(make(FakeBatches(errored))[0])

    slow = FakeBatches(succeeded(message()), polls=100)
    llm, _, _ = make(slow, poll_s=60, max_wait_s=120)
    with pytest.raises(BatchError, match="did not end"):
        parse(llm)
    assert slow.canceled == ["batch_1"]


def test_scheduled_runs_use_batches_and_hand_runs_do_not_unless_asked():
    settings = Settings(database_url="postgresql://x/y_test")
    assert uses_batch(settings, "schedule", None) is True
    assert uses_batch(settings, "cli", None) is False
    assert uses_batch(settings, "cli", True) is True
    assert uses_batch(settings, "schedule", False) is False
    off = Settings(database_url="postgresql://x/y_test", batch_scheduled_runs=False)
    assert uses_batch(off, "schedule", None) is False


def test_the_daily_and_monthly_caps_stop_a_run():
    spend = Spend(10, left_today=Decimal("1.00"), left_this_month=Decimal("5"))
    spend.add(Decimal("0.99"))
    spend.ensure_room()
    spend.add(Decimal("0.02"))
    with pytest.raises(BudgetExceeded, match="today's spending cap"):
        spend.ensure_room()

    monthly = Spend(10, left_today=Decimal("8"), left_this_month=Decimal("0.5"))
    monthly.add(Decimal("0.6"))
    with pytest.raises(BudgetExceeded, match="month's spending cap"):
        monthly.ensure_room()


@pytest.mark.db
def test_a_run_starts_with_what_the_caps_leave(conn, engine_conn):
    settings = Settings(database_url="postgresql://x/y_test")
    run_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'x', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()
    db.record_usage(engine_conn, run_id, "t", Usage("claude-opus-5-5", 1_000_000, 0))  # $4 today
    db.record_usage(
        engine_conn, run_id, "t", Usage("claude-opus-5-5", 1_000_000, 0, is_batch=True)
    )  # $2 today, flagged as a batch call
    assert conn.execute("SELECT count(*) FROM llm_usage WHERE is_batch").fetchone()[0] == 1

    # The defaults from settings ($20 a day, $300 a month) until the admin sets caps.
    spend = spend_for_run(engine_conn, settings)
    assert (spend.left_today, spend.left_this_month) == (Decimal(14), Decimal(294))

    conn.execute(
        "INSERT INTO app_config (key, value, updated_at) VALUES ('engine.budget', %s, now())",
        (json.dumps({"dailyUsd": 5, "monthlyUsd": 100}),),
    )
    conn.commit()
    spend = spend_for_run(engine_conn, settings)
    assert (spend.left_today, spend.left_this_month) == (Decimal(-1), Decimal(94))
    with pytest.raises(BudgetExceeded, match="today's spending cap"):
        spend.ensure_room()  # already over today's cap: no call is made


def test_the_anthropic_key_comes_from_settings():
    """pydantic-settings reads .env into Settings only; the client must get the key from there."""
    from examprep_engine.config import Settings, anthropic_client

    settings = Settings(database_url="postgresql://x/y", anthropic_api_key="sk-ant-test")
    assert anthropic_client(settings).api_key == "sk-ant-test"
