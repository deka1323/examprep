"""End-to-end generation runs against a real database, with a scripted model."""

import uuid
from decimal import Decimal

import pytest

from examprep_engine import db
from examprep_engine.config import Settings
from examprep_engine.contract import content_hash
from examprep_engine.generation import (
    BlindSolve,
    GeneratedQuestion,
    GenerationBatch,
    SolvedAnswer,
    Translation,
    generate_for_target,
)
from examprep_engine.runs import run_recorded

from .fakes import FakeLLM

pytestmark = pytest.mark.db


def question(stem, options, key, code, assamese=None):
    return GeneratedQuestion(
        english=Translation(stem=stem, options=options, explanation="1. Worked solution."),
        assamese=assamese
        or Translation(stem=f"অসমীয়া: {stem}", options=[f"{o} " for o in options], explanation=None),
        correct_option=key,
        difficulty="EASY",
        fact_ids=[],
        verification_code=code,
    )


def seed_target(conn, subject_code="MATHS", path="maths/percentage", explanation_required=True):
    subject_id, topic_id, target_id = (str(uuid.uuid4()) for _ in range(3))
    conn.execute(
        "INSERT INTO subjects (id, code, name_en, explanation_required) VALUES (%s, %s, %s, %s)",
        (subject_id, subject_code, subject_code.title(), explanation_required),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, %s, %s, %s, 1)",
        (topic_id, subject_id, path.split("/")[-1], "Topic", path),
    )
    conn.execute(
        """INSERT INTO generation_targets (id, topic_id, difficulty, target_count, updated_at)
           VALUES (%s, %s, 'EASY', 20, now())""",
        (target_id, topic_id),
    )
    conn.commit()
    return target_id


def settings(url, **overrides):
    return Settings(database_url=url, batch_size=5, **overrides)


def test_a_batch_goes_through_every_check(conn, database_url):
    target_id = seed_target(conn)
    duplicate = question("What is 50% of 80?", ["40", "20", "60", "80"], 0, "answer = 40")
    # A published question with the same content already exists.
    existing_hash = content_hash({"translations": {"en": duplicate.english.model_dump()}})
    conn.execute(
        """INSERT INTO questions (id, origin, difficulty, correct_option, content_hash, status, updated_at)
           VALUES (%s, 'GENERATED', 'EASY', 0, %s, 'PUBLISHED', now())""",
        (str(uuid.uuid4()), existing_hash),
    )
    conn.commit()

    script = {
        "generate": [
            GenerationBatch(
                questions=[
                    question(
                        "What is 25% of 200?",
                        ["25", "50", "75", "100"],
                        1,
                        "answer = 200 * 25 / 100",
                    ),
                    question(
                        "What is 10% of 300?",
                        ["30", "3", "300", "33"],
                        1,
                        "answer = 300 * 10 / 100",
                    ),
                    duplicate,
                    question("What is 1 + 1?", ["2", "2", "3", "4"], 0, "answer = 2"),
                    question("What is 20% of 50?", ["5", "10", "15", "20"], 1, "answer = 50 * 0.2"),
                ]
            )
        ],
        # Only the three that pass the gates reach the solver, renumbered 0..2.
        "blind_solve": [
            BlindSolve(
                answers=[
                    SolvedAnswer(index=0, chosen_option=1, confident=True),
                    SolvedAnswer(index=1, chosen_option=0, confident=True),
                    SolvedAnswer(index=2, chosen_option=2, confident=True),
                ]
            )
        ],
    }
    fake: list[FakeLLM] = []

    def factory(on_usage):
        fake.append(FakeLLM(on_usage, script))
        return fake[0]

    config = settings(database_url)

    def work(c, llm, run_id, spend):
        target = db.load_target(c, target_id)
        return generate_for_target(
            c, llm, config, run_id=run_id, target=target, count=5, spend=spend, embedder=None
        ).as_json()

    run_id = run_recorded(config, "generate-for-target", "test", {}, work, llm_factory=factory)

    drafts = conn.execute(
        """SELECT payload -> 'translations' -> 'en' ->> 'stem' AS stem, status, confidence,
                  reject_reason, checks FROM question_drafts WHERE run_id = %s""",
        (run_id,),
    ).fetchall()
    by_stem = {row[0]: row for row in drafts}
    assert len(drafts) == 5

    good = by_stem["What is 25% of 200?"]
    assert good[1] == "NEEDS_REVIEW" and good[2] == 1.0

    wrong_key = by_stem["What is 10% of 300?"]
    assert wrong_key[1] == "REJECTED_AUTO"
    assert "solver picked 0, key is 1" in wrong_key[3]
    assert wrong_key[4]["math"]["passed"] is False  # the program computed 30, the key says 3

    assert by_stem["What is 50% of 80?"][1] == "REJECTED_AUTO"
    assert "already in the question bank" in by_stem["What is 50% of 80?"][3]

    invalid = by_stem["What is 1 + 1?"]
    assert invalid[1] == "REJECTED_AUTO" and "duplicate options" in invalid[3]

    # Solver and program disagree: kept for a human to decide, with low confidence.
    disputed = by_stem["What is 20% of 50?"]
    assert disputed[1] == "NEEDS_REVIEW" and disputed[2] == 0.375

    run = conn.execute(
        "SELECT status, stats, cost_usd FROM pipeline_runs WHERE id = %s", (run_id,)
    ).fetchone()
    assert run[0] == "SUCCEEDED"
    assert run[1]["needsReview"] == 2 and run[1]["rejectedAuto"] == 3
    # Two calls, each 2000 in + 1000 out + 500 cache read at Opus 5.5 prices = $0.0281.
    assert run[2] == Decimal("0.0562")
    assert (
        conn.execute("SELECT count(*) FROM llm_usage WHERE run_id = %s", (run_id,)).fetchone()[0]
        == 2
    )
    # Maths: the model was asked for verification programs; the solver never saw the key.
    assert "Include verification_code" in fake[0].calls[0]["user"]
    assert fake[0].calls[0]["effort"] == "high" and fake[0].calls[1]["effort"] == "medium"
    assert "correct" not in fake[0].calls[1]["user"].lower()


def test_fact_grounded_subjects_need_verified_facts(conn, database_url):
    target_id = seed_target(
        conn, subject_code="GK", path="gk/assam-history", explanation_required=False
    )
    calls: list[FakeLLM] = []

    def factory(on_usage):
        calls.append(FakeLLM(on_usage, {}))
        return calls[0]

    config = settings(database_url)

    def work(c, llm, run_id, spend):
        target = db.load_target(c, target_id)
        return generate_for_target(
            c, llm, config, run_id=run_id, target=target, count=5, spend=spend, embedder=None
        ).as_json()

    run_id = run_recorded(config, "generate-for-target", "test", {}, work, llm_factory=factory)
    assert calls[0].calls == []  # no model call without facts
    stats = conn.execute("SELECT stats FROM pipeline_runs WHERE id = %s", (run_id,)).fetchone()[0]
    assert stats["rejectReasons"] == {"no_verified_facts": 1}


def test_the_run_budget_stops_further_calls(conn, database_url):
    target_id = seed_target(conn)
    script = {
        "generate": [
            GenerationBatch(
                questions=[question("What is 1% of 100?", ["1", "2", "3", "4"], 0, "answer = 1")]
            )
        ]
    }
    calls: list[FakeLLM] = []

    def factory(on_usage):
        calls.append(FakeLLM(on_usage, script))
        return calls[0]

    config = settings(database_url, run_budget_usd=0.01)

    def work(c, llm, run_id, spend):
        target = db.load_target(c, target_id)
        return generate_for_target(
            c, llm, config, run_id=run_id, target=target, count=5, spend=spend, embedder=None
        ).as_json()

    run_id = run_recorded(config, "generate-for-target", "test", {}, work, llm_factory=factory)
    assert [call["purpose"] for call in calls[0].calls] == ["generate"]  # blind solve not attempted
    status, stats = conn.execute(
        "SELECT status, stats FROM pipeline_runs WHERE id = %s", (run_id,)
    ).fetchone()
    assert status == "SUCCEEDED" and "budget" in stats["stoppedBy"]


def test_gap_planning_skips_full_targets(conn, database_url):
    seed_target(conn)
    with db.connect(database_url) as c:
        targets = db.targets_with_gaps(c, 10)
    assert len(targets) == 1 and targets[0].gap == 20
