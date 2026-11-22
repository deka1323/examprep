"""Calibration, current affairs and the encouragement library against a real database."""

import uuid
from datetime import date, timedelta

import pytest

from examprep_engine.calibration import calibrate, difficulty_for, irt_difficulty
from examprep_engine.config import Settings
from examprep_engine.current_affairs import (
    assemble_daily_quiz,
    questions_from_fresh_facts,
    titles,
)
from examprep_engine.encouragement import Message, MessageBatch, write_encouragement
from examprep_engine.generation import (
    BlindSolve,
    GeneratedQuestion,
    GenerationBatch,
    SolvedAnswer,
    Spend,
    Translation,
)

from .fakes import FakeLLM

pytestmark = pytest.mark.db
SETTINGS = Settings(database_url="postgresql://x/y_test")


def question(
    conn, difficulty="MEDIUM", status="PUBLISHED", current_affairs=False, published_days_ago=1
):
    qid = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO questions (id, origin, difficulty, correct_option, content_hash, status,
                                  is_current_affairs, published_at, updated_at)
           VALUES (%s, 'GENERATED', %s, 0, %s, %s, %s, now() - make_interval(days => %s), now())""",
        (qid, difficulty, qid, status, current_affairs, published_days_ago),
    )
    conn.execute("INSERT INTO question_stats (question_id) VALUES (%s)", (qid,))
    return qid


def student(conn, answers):
    """One student with one attempt; answers = [(question_id, selected_option)] (key is 0)."""
    user_id, attempt_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO users (id, name, email, updated_at) VALUES (%s, 's', %s, now())",
        (user_id, f"{user_id}@t.test"),
    )
    conn.execute(
        """INSERT INTO attempts (id, user_id, kind, client_attempt_id, language, question_count, started_at)
           VALUES (%s, %s, 'PRACTICE', %s, 'AS', %s, now())""",
        (attempt_id, user_id, attempt_id, len(answers)),
    )
    for position, (qid, selected) in enumerate(answers):
        conn.execute(
            """INSERT INTO attempt_answers (attempt_id, question_id, user_id, position, selected_option,
                                            is_correct, time_ms, answered_at)
               VALUES (%s, %s, %s, %s, %s, %s, 30000, now())""",
            (
                attempt_id,
                qid,
                user_id,
                position,
                selected,
                None if selected is None else selected == 0,
            ),
        )


def test_calibration_relabels_and_suspends_a_likely_wrong_key(conn, engine_conn):
    fillers = [question(conn) for _ in range(24)]
    wrong_key = question(conn)
    healthy = question(conn)
    too_easy = question(conn, difficulty="HARD")
    for i in range(40):
        strong = i < 20
        # Strong students get the fillers right; weak ones get 6 of 24 right.
        answers = [(qid, 0 if strong or n < 6 else 1) for n, qid in enumerate(fillers)]
        answers.append((wrong_key, 2 if strong else 0))  # strong students "miss" the key
        answers.append((healthy, 0 if strong or i % 4 == 0 else 3))
        answers.append((too_easy, 0 if i != 39 else 1))
        student(conn, answers)
    conn.commit()

    stats = calibrate(engine_conn, SETTINGS)
    assert stats.suspended == 1

    status, reason = conn.execute(
        "SELECT status, suspended_reason FROM questions WHERE id = %s", (wrong_key,)
    ).fetchone()
    assert status == "SUSPENDED" and "wrong answer key" in reason
    assert (
        conn.execute("SELECT status FROM questions WHERE id = %s", (healthy,)).fetchone()[0]
        == "PUBLISHED"
    )
    picks, pb = conn.execute(
        "SELECT option_picks, point_biserial FROM question_stats WHERE question_id = %s",
        (wrong_key,),
    ).fetchone()
    assert picks == [20, 0, 20, 0] and pb < -0.1

    difficulty, irt = conn.execute(
        "SELECT difficulty, irt_difficulty FROM questions WHERE id = %s", (too_easy,)
    ).fetchone()
    assert difficulty == "EASY" and irt < 0
    assert (
        conn.execute(
            "SELECT count(*) FROM outbox_events WHERE type = 'question.suspended'"
        ).fetchone()[0]
        == 1
    )
    assert (
        conn.execute(
            "SELECT count(*) FROM audit_logs WHERE action = 'question.suspend' AND actor_type = 'pipeline'"
        ).fetchone()[0]
        == 1
    )

    # Running again changes nothing more (already suspended, labels stable).
    again = calibrate(engine_conn, SETTINGS)
    assert again.suspended == 0 and again.relabelled == 0


def test_student_reports_suspend_a_question(conn, engine_conn):
    qid = question(conn)
    for _ in range(3):
        user_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO users (id, name, email, updated_at) VALUES (%s, 's', %s, now())",
            (user_id, f"{user_id}@t.test"),
        )
        conn.execute(
            "INSERT INTO question_reports (id, question_id, user_id, language, reason) VALUES (%s, %s, %s, 'AS', 'WRONG_ANSWER')",
            (str(uuid.uuid4()), qid, user_id),
        )
    conn.commit()
    assert calibrate(engine_conn, SETTINGS).suspended == 1
    assert (
        conn.execute("SELECT suspended_reason FROM questions WHERE id = %s", (qid,)).fetchone()[0]
        == "3 open reports from students"
    )


def test_difficulty_bands():
    assert [difficulty_for(p) for p in (0.9, 0.55, 0.2)] == ["EASY", "MEDIUM", "HARD"]
    assert irt_difficulty(0.5) == 0 and irt_difficulty(1.0) < -4


def seed_ca_topic(conn):
    subject_id, topic_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO subjects (id, code, name_en) VALUES (%s, 'CURRENT_AFFAIRS', 'Current Affairs')",
        (subject_id,),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'assam', 'Assam', 'current-affairs/assam', 1)",
        (topic_id, subject_id),
    )
    return topic_id


def test_current_affairs_questions_come_only_from_fresh_unused_facts(conn, engine_conn):
    topic_id = seed_ca_topic(conn)
    fresh, old = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        """INSERT INTO fact_entries (id, topic_id, statement_en, source_url, verified_at) VALUES
           (%s, %s, 'The Assam cabinet approved 1,000 new teacher posts on 18 November 2026.', 'https://news.example/1', now() - interval '1 day'),
           (%s, %s, 'An older verified fact from last month about a state scheme in Assam.', 'https://news.example/2', now() - interval '30 days')""",
        (fresh, topic_id, old, topic_id),
    )
    conn.commit()
    generated = GeneratedQuestion(
        english=Translation(
            stem="How many teacher posts did the Assam cabinet approve in November 2026?",
            options=["500", "1,000", "1,500", "2,000"],
            explanation="The cabinet approved 1,000 posts.",
        ),
        assamese=Translation(
            stem="২০২৬ চনৰ নৱেম্বৰত অসম কেবিনেটে কিমানটা শিক্ষকৰ পদ অনুমোদন কৰিছিল?",
            options=["৫০০", "১,০০০", "১,৫০০", "২,০০০"],
            explanation=None,
        ),
        correct_option=1,
        difficulty="EASY",
        fact_ids=[fresh],
        verification_code=None,
    )
    llm = FakeLLM(
        lambda *_: None,
        {
            "generate": [GenerationBatch(questions=[generated])],
            "blind_solve": [
                BlindSolve(answers=[SolvedAnswer(index=0, chosen_option=1, confident=True)])
            ],
        },
    )
    run_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'current-affairs', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()

    stats = questions_from_fresh_facts(
        engine_conn, llm, SETTINGS, run_id=run_id, spend=Spend(5), embedder=None
    )
    assert stats.topics == 1 and stats.drafts == 1
    prompt = llm.calls[0]["user"]
    assert fresh in prompt and old not in prompt  # only this week's facts
    payload = conn.execute("SELECT payload FROM question_drafts").fetchone()[0]
    assert payload["isCurrentAffairs"] is True and payload["validUntil"]

    # Once a draft cites the fact, it is not "fresh" any more.
    again = questions_from_fresh_facts(
        engine_conn,
        FakeLLM(lambda *_: None, {}),
        SETTINGS,
        run_id=run_id,
        spend=Spend(5),
        embedder=None,
    )
    assert again.topics == 0


def test_the_daily_quiz_uses_recent_unused_questions_once(conn, engine_conn):
    recent = [question(conn, current_affairs=True, published_days_ago=d) for d in range(1, 7)]
    question(conn, current_affairs=True, published_days_ago=30)  # too old
    question(conn, current_affairs=False)  # not current affairs
    conn.commit()
    today = date(2026, 11, 23)
    result = assemble_daily_quiz(engine_conn, today)
    assert result["status"] == "created" and result["questions"] == 6
    used = {row[0] for row in conn.execute("SELECT question_id::text FROM quiz_questions")}
    assert used == set(recent)
    title_en, title_as = conn.execute("SELECT title_en, title_as FROM quizzes").fetchone()
    assert (title_en, title_as) == titles(today)
    assert assemble_daily_quiz(engine_conn, today)["status"] == "exists"
    # Tomorrow: every recent question has been used, so there is no quiz.
    assert assemble_daily_quiz(engine_conn, today + timedelta(days=1)) == {
        "status": "not_enough_questions",
        "available": 0,
    }


def test_titles_in_assamese():
    assert titles(date(2026, 11, 23)) == (
        "Current affairs · 23 November 2026",
        "সাম্প্ৰতিক পৰিঘটনা · ২৩ নৱেম্বৰ ২০২৬",
    )


def test_encouragement_drafts_in_both_languages(conn, engine_conn):
    good = Message(
        title_en=None,
        body_en="Ten questions before tea. Tomorrow you'll thank today's you.",
        title_as=None,
        body_as="চাহৰ আগতে দহটা প্ৰশ্ন। কাইলৈ আজিৰ নিজকে ধন্যবাদ দিবা।",
        tags=["morning", "not-a-tag"],
    )
    too_long = Message(title_en=None, body_en="x" * 130, title_as=None, body_as="ক", tags=[])
    duplicate = Message(
        title_en=None,
        body_en="  ten questions before tea.  Tomorrow you'll thank today's you. ",
        title_as=None,
        body_as="…",
        tags=[],
    )
    # Kinds run in order TIP, MOTIVATION, REMINDER, STUDY_HACK, EXAM_STRATEGY.
    script = {
        "write_encouragement": [
            MessageBatch(messages=[good, duplicate]),
            MessageBatch(messages=[]),
            MessageBatch(messages=[too_long]),  # 130 characters: over the 120 push limit
            MessageBatch(messages=[]),
            MessageBatch(messages=[]),
        ]
    }
    llm = FakeLLM(lambda *_: None, script)
    stats = write_encouragement(engine_conn, llm, SETTINGS, spend=Spend(5))
    assert stats.added == {
        "TIP": 1,
        "MOTIVATION": 0,
        "REMINDER": 0,
        "STUDY_HACK": 0,
        "EXAM_STRATEGY": 0,
    }
    assert stats.skipped == {"duplicate": 1, "too_long": 1}
    rows = conn.execute(
        "SELECT kind, language, status, tags FROM content_items ORDER BY language"
    ).fetchall()
    assert {(r[0], r[1], r[2]) for r in rows} == {("TIP", "AS", "DRAFT"), ("TIP", "EN", "DRAFT")}
    assert all(r[3] == ["morning"] for r in rows)  # unknown tags dropped
