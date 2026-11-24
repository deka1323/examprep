"""Near-duplicate search: the similarity gate, stored embeddings, and the embed-questions job."""

import uuid

import pytest

from examprep_engine import db
from examprep_engine.bank_embeddings import embed_questions
from examprep_engine.embeddings import question_text_of
from examprep_engine.generation import (
    BlindSolve,
    Candidate,
    GenerationBatch,
    SolvedAnswer,
    generate_for_target,
    similarity_checks,
)
from examprep_engine.runs import run_recorded

from .fakes import FakeEmbedder, FakeLLM
from .test_generation_db import question, seed_target, settings

pytestmark = pytest.mark.db

BANK_STEM, BANK_OPTIONS = "What is 25% of 80?", ["20", "25", "40", "80"]


def bank_question(conn, stem=BANK_STEM, options=BANK_OPTIONS, status="PUBLISHED"):
    qid = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO questions (id, origin, difficulty, correct_option, content_hash, status, updated_at)
           VALUES (%s, 'GENERATED', 'EASY', 0, %s, %s, now())""",
        (qid, qid, status),
    )
    conn.execute(
        """INSERT INTO question_translations (question_id, language, stem, options, updated_at)
           VALUES (%s, 'EN', %s, %s, now())""",
        (qid, stem, __import__("json").dumps(options)),
    )
    return qid


def run(database_url, target_id, generated, solved, embedder):
    script = {
        "generate": [GenerationBatch(questions=generated)],
        "blind_solve": [BlindSolve(answers=solved)],
    }
    config = settings(database_url)

    def work(c, llm, run_id, spend):
        target = db.load_target(c, target_id)
        return generate_for_target(
            c,
            llm,
            config,
            run_id=run_id,
            target=target,
            count=len(generated),
            spend=spend,
            embedder=embedder,
        ).as_json()

    return run_recorded(
        config,
        "generate-for-target",
        "test",
        {},
        work,
        llm_factory=lambda on_usage: FakeLLM(on_usage, script),
    )


def drafts(conn, run_id):
    rows = conn.execute(
        """SELECT payload -> 'translations' -> 'en' ->> 'stem', status, reject_reason,
                  checks -> 'similar', embedding_model, nearest_question_id::text,
                  nearest_similarity
             FROM question_drafts WHERE run_id = %s""",
        (run_id,),
    ).fetchall()
    return {row[0]: row[1:] for row in rows}


def test_reworded_copies_are_rejected_and_new_questions_remember_their_nearest(
    conn, engine_conn, database_url
):
    target_id = seed_target(conn)
    embedder = FakeEmbedder()
    bank_id = bank_question(conn)
    conn.commit()
    db.save_question_embedding(
        engine_conn,
        bank_id,
        embedder.model,
        embedder.embed([question_text_of(BANK_STEM, BANK_OPTIONS)])[0],
    )
    engine_conn.commit()

    walk = "A man walks for 3 hours at 4 km per hour. How far does he walk?"
    run_id = run(
        database_url,
        target_id,
        [
            question("What is 25 percent of 80?", BANK_OPTIONS, 0, "answer = 20"),
            question(walk, ["12 km", "7 km", "1 km", "16 km"], 0, "answer = 12"),
            question(
                walk.replace("A man", "A woman"),
                ["12 km", "7 km", "1 km", "16 km"],
                0,
                "answer = 12",
            ),
        ],
        [SolvedAnswer(index=0, chosen_option=0, confident=True)],
        embedder,
    )
    by_stem = drafts(conn, run_id)

    copy = by_stem["What is 25 percent of 80?"]
    assert copy[0] == "REJECTED_AUTO"
    assert "similar: reworded copy of Q#1" in copy[1]
    assert copy[4] == bank_id  # the reviewer can open the original

    fresh = by_stem[walk]
    assert fresh[0] == "NEEDS_REVIEW"
    assert fresh[2]["passed"] is True and fresh[2]["detail"].startswith("closest: Q#1")
    assert fresh[3] == "fake-embed-1" and fresh[4] == bank_id and fresh[5] < 0.92

    twin = by_stem[walk.replace("A man", "A woman")]
    assert twin[0] == "REJECTED_AUTO"
    assert "another question in this batch" in twin[1]

    # Next run: a rewording of the draft still waiting for review is caught too.
    run_id = run(
        database_url,
        target_id,
        [
            question(
                walk.replace("How far", "What distance"),
                ["12 km", "7 km", "1 km", "16 km"],
                0,
                "answer = 12",
            )
        ],
        [],
        embedder,
    )
    (later,) = drafts(conn, run_id).values()
    assert later[0] == "REJECTED_AUTO" and "a draft awaiting review" in later[1]


def candidate(stem, options=BANK_OPTIONS):
    return Candidate({"translations": {"en": {"stem": stem, "options": options}}}, None)


def test_without_a_provider_the_check_says_so(engine_conn, database_url):
    item = candidate("Anything?")
    similarity_checks(engine_conn, None, settings(database_url), [item])
    assert item.checks["similar"].passed is None
    assert "no embedding provider" in item.checks["similar"].detail
    assert item.embedding is None


def test_previous_year_matches_are_shown_but_never_reject(conn, engine_conn, database_url):
    embedder = FakeEmbedder()
    bank_id = bank_question(conn)
    conn.commit()
    db.save_question_embedding(
        engine_conn,
        bank_id,
        embedder.model,
        embedder.embed([question_text_of(BANK_STEM, BANK_OPTIONS)])[0],
    )
    item = candidate(BANK_STEM)
    similarity_checks(engine_conn, embedder, settings(database_url), [item], gate=False)
    assert item.checks["similar"].passed is False
    assert item.gate_failures == []


def test_the_embed_job_fills_gaps_and_follows_model_changes(conn, engine_conn):
    live = bank_question(conn)
    bank_question(conn, stem="Retired one?", status="RETIRED")
    conn.commit()

    assert embed_questions(engine_conn, None, 100) == {
        "skipped": "no embedding provider configured"
    }
    assert embed_questions(engine_conn, FakeEmbedder(), 100)["embedded"] == 1
    assert embed_questions(engine_conn, FakeEmbedder(), 100) == {
        "embedded": 0,
        "referencesEmbedded": 0,
        "model": "fake-embed-1",
    }

    newer = FakeEmbedder("fake-embed-2")
    assert embed_questions(engine_conn, newer, 100)["embedded"] == 1
    rows = conn.execute("SELECT question_id::text, model FROM question_embeddings").fetchall()
    assert rows == [(live, "fake-embed-2")]
