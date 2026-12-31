"""Daily quizzes per paper, previous-year paper import and PYQ style examples."""

import uuid
from datetime import date, timedelta

import httpx
import pytest

from examprep_engine import db
from examprep_engine.config import Settings
from examprep_engine.daily_quiz import build_daily_quizzes
from examprep_engine.fetch import Fetcher
from examprep_engine.generation import BlindSolve, BudgetExceeded, SolvedAnswer, Spend
from examprep_engine.pyq import PaperOutline, PyqBatch, PyqQuestion, import_pyqs
from examprep_engine.storage import LocalStorage

from .fakes import FakeLLM

pytestmark = pytest.mark.db
SETTINGS = Settings(database_url="postgresql://x/y_test")


def seed_paper(conn, active=True):
    body, exam, paper = (str(uuid.uuid4()) for _ in range(3))
    conn.execute(
        "INSERT INTO recruitment_bodies (id, code, name_en) VALUES (%s, %s, 'Board')",
        (body, f"B{body[:6]}"),
    )
    conn.execute(
        """INSERT INTO exams (id, code, slug, name_en, category, body_id, is_active, updated_at)
           VALUES (%s, %s, %s, 'Exam', 'GENERAL_ADMINISTRATION', %s, %s, now())""",
        (exam, f"E{exam[:6]}".upper(), f"e-{exam[:8]}", body, active),
    )
    conn.execute(
        "INSERT INTO exam_papers (id, exam_id, code, name_en, is_active) VALUES (%s, %s, 'HS', 'HS', %s)",
        (paper, exam, active),
    )
    return paper


def seed_topics(conn):
    subject, maths, history = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO subjects (id, code, name_en) VALUES (%s, %s, 'Subject')",
        (subject, f"S{subject[:6]}"),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'percentage', 'Percentage', 'maths/percentage', 1)",
        (maths, subject),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'assam-history', 'History of Assam', 'gk/assam-history', 1)",
        (history, subject),
    )
    return subject, maths, history


def publish_syllabus(conn, paper, subject, topics):
    syllabus, ss = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO syllabi (id, exam_paper_id, version, status, updated_at) VALUES (%s, %s, 1, 'PUBLISHED', now())",
        (syllabus, paper),
    )
    conn.execute(
        "INSERT INTO syllabus_subjects (id, syllabus_id, subject_id) VALUES (%s, %s, %s)",
        (ss, syllabus, subject),
    )
    for topic in topics:
        conn.execute(
            "INSERT INTO syllabus_topics (id, syllabus_subject_id, topic_id) VALUES (%s, %s, %s)",
            (str(uuid.uuid4()), ss, topic),
        )


def question(conn, topic, difficulty, origin="GENERATED", stem="Q?", year=None):
    qid = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO questions (id, origin, difficulty, correct_option, content_hash, status, pyq_year, published_at, updated_at)
           VALUES (%s, %s, %s, 0, %s, 'PUBLISHED', %s, now(), now())""",
        (qid, origin, difficulty, qid, year),
    )
    conn.execute(
        "INSERT INTO question_topics (question_id, topic_id) VALUES (%s, %s)", (qid, topic)
    )
    conn.execute(
        "INSERT INTO question_translations (question_id, language, stem, options, updated_at) VALUES (%s, 'EN', %s, '[\"a\",\"b\"]', now())",
        (qid, stem),
    )
    return qid


def test_daily_quizzes_mix_order_and_never_repeat(conn, engine_conn):
    paper = seed_paper(conn)
    inactive = seed_paper(conn, active=False)
    subject, maths, history = seed_topics(conn)
    publish_syllabus(conn, paper, subject, [maths, history])
    publish_syllabus(conn, inactive, subject, [maths])
    for difficulty, n in (("EASY", 10), ("MEDIUM", 10), ("HARD", 4)):
        for i in range(n):
            question(conn, maths if i % 2 else history, difficulty)
    conn.commit()

    today = date(2026, 11, 23)
    stats = build_daily_quizzes(engine_conn, today)
    assert len(stats.created) == 1  # the inactive exam gets none
    rows = conn.execute(
        """SELECT q.difficulty FROM quiz_questions qq JOIN quizzes z ON z.id = qq.quiz_id
             JOIN questions q ON q.id = qq.question_id ORDER BY qq.position"""
    ).fetchall()
    assert [r[0] for r in rows] == ["EASY"] * 4 + ["MEDIUM"] * 4 + ["HARD"] * 2
    assert build_daily_quizzes(engine_conn, today).skipped  # already built today

    first = {r[0] for r in conn.execute("SELECT question_id FROM quiz_questions")}
    build_daily_quizzes(engine_conn, today + timedelta(days=1))
    second = {
        r[0]
        for r in conn.execute(
            """SELECT qq.question_id FROM quiz_questions qq JOIN quizzes z ON z.id = qq.quiz_id
                WHERE z.available_from = (SELECT max(available_from) FROM quizzes)"""
        )
    }
    assert second and not (first & second)  # no repeats within 60 days


def test_a_thin_level_is_topped_up_from_the_others(conn, engine_conn):
    paper = seed_paper(conn)
    subject, maths, _ = seed_topics(conn)
    publish_syllabus(conn, paper, subject, [maths])
    for _ in range(8):
        question(conn, maths, "EASY")
    conn.commit()
    build_daily_quizzes(engine_conn, date(2026, 11, 23))
    assert conn.execute("SELECT question_count FROM quizzes").fetchone()[0] == 8


def pdf_site(pages):
    def handler(request):
        status, body = pages.get(request.url.path, (404, b""))
        return httpx.Response(status, content=body, headers={"content-type": "application/pdf"})

    return Fetcher(
        httpx.Client(transport=httpx.MockTransport(handler)), resolver=lambda host: ["103.10.20.30"]
    )


def pyq(number, key_source, needs_figure=False):
    return PyqQuestion(
        number=number,
        stem_en=f"In which year was the Battle of Saraighat fought? ({number})",
        options_en=["1661", "1667", "1671", "1682"],
        english_translated=False,
        stem_as=f"শৰাইঘাটৰ যুদ্ধ কোন চনত হৈছিল? ({number})",
        options_as=["১৬৬১", "১৬৬৭", "১৬৭১", "১৬৮২"],
        correct_option=2,
        key_source=key_source,
        explanation_en=None,
        topic_path="gk/assam-history",
        difficulty="MEDIUM",
        needs_figure=needs_figure,
    )


def test_a_previous_year_paper_becomes_pyq_drafts(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    seed_topics(conn)
    import_id, run_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        """INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url, answer_key_url)
           VALUES (%s, %s, 2023, 'https://board.example/2023.pdf', 'https://board.example/2023-key.pdf')""",
        (import_id, paper),
    )
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'import-pyqs', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()
    llm = FakeLLM(
        lambda *_: None,
        {
            "pyq_outline": [PaperOutline(total_questions=3, languages=["en", "as"])],
            "pyq_transcribe": [
                PyqBatch(
                    questions=[
                        pyq(1, "answer_key"),
                        pyq(2, "model"),
                        pyq(3, "answer_key", needs_figure=True),
                    ]
                )
            ],
            "blind_solve": [
                BlindSolve(
                    answers=[
                        SolvedAnswer(index=0, chosen_option=2, confident=True),
                        SolvedAnswer(index=1, chosen_option=2, confident=True),
                    ]
                )
            ],
        },
    )
    site = pdf_site(
        {
            "/robots.txt": (404, b""),
            "/2023.pdf": (200, b"%PDF-1.7 paper"),
            "/2023-key.pdf": (200, b"%PDF-1.7 key"),
        }
    )

    stats = import_pyqs(
        engine_conn,
        llm,
        site,
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=run_id,
        spend=Spend(5),
        embedder=None,
    )
    assert stats.imports[import_id]["skipped"] == {"needs_figure": 1}
    assert len(llm.calls[0]["document"]) == 2  # paper and answer key
    drafts = conn.execute(
        "SELECT payload, confidence, checks FROM question_drafts ORDER BY payload->'translations'->'en'->>'stem'"
    ).fetchall()
    assert len(drafts) == 2
    official, model_key = drafts
    assert official[0]["origin"] == "PYQ_OFFICIAL" and official[0]["pyq"] == {
        "examPaperId": paper,
        "year": 2023,
    }
    assert official[1] == 1.0 and official[2]["key"]["passed"] is True
    assert model_key[1] == 0.625 and model_key[2]["key"]["passed"] is False
    status, found, created = conn.execute(
        "SELECT status, questions_found, drafts_created FROM pyq_imports"
    ).fetchone()
    assert (status, found, created) == ("DONE", 3, 2)
    # The paper itself is kept for students; the answer key isn't.
    files = conn.execute("SELECT bytes FROM source_document_files").fetchall()
    assert [bytes(f[0]) for f in files] == [b"%PDF-1.7 paper"]


def test_an_unreachable_paper_fails_the_import_clearly(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    seed_topics(conn)
    conn.execute(
        "INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url) VALUES (%s, %s, 2022, 'https://board.example/missing.pdf')",
        (str(uuid.uuid4()), paper),
    )
    conn.commit()
    import_pyqs(
        engine_conn,
        FakeLLM(lambda *_: None, {}),
        pdf_site({}),
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=str(uuid.uuid4()),
        spend=Spend(5),
        embedder=None,
    )
    status, error = conn.execute("SELECT status, error FROM pyq_imports").fetchone()
    assert status == "FAILED" and "not found" in error


def test_pyq_style_examples_cover_subtopics(conn, engine_conn):
    seed_topics(conn)
    subject = conn.execute(
        "SELECT subject_id FROM topics WHERE path = 'gk/assam-history'"
    ).fetchone()[0]
    child = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'ahom', 'Ahom kingdom', 'gk/assam-history/ahom', 2)",
        (child, subject),
    )
    question(
        conn,
        child,
        "MEDIUM",
        origin="PYQ_OFFICIAL",
        stem="Who founded the Ahom kingdom?",
        year=2021,
    )
    question(conn, child, "MEDIUM", stem="A generated question")
    conn.commit()
    assert db.pyq_examples(engine_conn, "gk/assam-history") == ["Who founded the Ahom kingdom?"]


def test_an_import_stopped_by_the_budget_resumes_where_it_stopped(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    seed_topics(conn)
    import_id = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url, answer_key_url)
           VALUES (%s, %s, 2024, 'https://board.example/2024.pdf', 'https://board.example/2024-key.pdf')""",
        (import_id, paper),
    )
    conn.commit()
    site = pdf_site(
        {
            "/robots.txt": (404, b""),
            "/2024.pdf": (200, b"%PDF-1.7 paper"),
            "/2024-key.pdf": (200, b"%PDF-1.7 key"),
        }
    )

    def solved(count):
        return BlindSolve(
            answers=[SolvedAnswer(index=i, chosen_option=2, confident=True) for i in range(count)]
        )

    def run(llm, spend):
        run_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'import-pyqs', 'RUNNING', 'test')",
            (run_id,),
        )
        conn.commit()
        return import_pyqs(
            engine_conn,
            llm,
            site,
            LocalStorage(tmp_path),
            SETTINGS,
            run_id=run_id,
            spend=spend,
            embedder=None,
        )

    # 20 questions: the budget runs out after the first batch (questions 1-15) is saved.
    spend = Spend(0.07)
    first = FakeLLM(
        lambda _purpose, usage: spend.add(usage.cost_usd),
        {
            "pyq_outline": [PaperOutline(total_questions=20, languages=["en", "as"])],
            "pyq_transcribe": [PyqBatch(questions=[pyq(1, "answer_key"), pyq(2, "answer_key")])],
            "blind_solve": [solved(2)],
        },
    )
    with pytest.raises(BudgetExceeded):
        run(first, spend)
    row = conn.execute(
        "SELECT status, resume_from, questions_found, drafts_created FROM pyq_imports"
    ).fetchone()
    assert row == ("PENDING", 16, 20, 2)

    # The next run carries on at question 16 and never drafts 1-15 again.
    second = FakeLLM(
        lambda *_: None,
        {
            "pyq_outline": [PaperOutline(total_questions=20, languages=["en", "as"])],
            "pyq_transcribe": [PyqBatch(questions=[pyq(16, "answer_key")])],
            "blind_solve": [solved(1)],
        },
    )
    stats = run(second, Spend(5))
    assert "Transcribe questions 16 to 20" in second.calls[1]["user"]
    assert stats.imports[import_id]["resumedFrom"] == 16
    row = conn.execute(
        "SELECT status, resume_from, questions_found, drafts_created FROM pyq_imports"
    ).fetchone()
    assert row == ("DONE", None, 20, 3)
    assert conn.execute("SELECT count(*) FROM question_drafts").fetchone()[0] == 3


def test_one_read_fills_the_drafts_and_the_reference_library(conn, engine_conn, tmp_path):
    from examprep_engine.reference import import_references

    paper = seed_paper(conn)
    seed_topics(conn)
    url = "https://board.example/2024.pdf"
    conn.execute(
        """INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url, answer_key_url)
           VALUES (%s, %s, 2024, %s, 'https://board.example/2024-key.pdf')""",
        (str(uuid.uuid4()), paper, url),
    )
    # The seed also queued the same paper for the reference library.
    queued = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO reference_collections (id, name, kind, rights, exam_paper_id, year, url)
           VALUES (%s, 'Queued', 'OFFICIAL_PAPER', 'OFFICIAL', %s, 2024, %s)""",
        (queued, paper, url),
    )
    run_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'x', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()

    # While the previous-year import covers the paper, the reference job leaves it alone.
    nothing = FakeLLM(lambda *_: None, {})
    stats = import_references(
        engine_conn,
        nothing,
        pdf_site({}),
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=run_id,
        spend=Spend(5),
        embedder=None,
    )
    assert stats.collections == {} and nothing.calls == []

    translated = pyq(2, "model").model_copy(
        update={"english_translated": True, "stem_as": "অসমৰ প্ৰশ্ন?", "format": "STATEMENT_BASED"}
    )
    llm = FakeLLM(
        lambda *_: None,
        {
            "pyq_outline": [PaperOutline(total_questions=3, languages=["en", "as"])],
            "pyq_transcribe": [
                PyqBatch(
                    questions=[
                        pyq(1, "answer_key").model_copy(update={"pattern": "in which year"}),
                        translated,
                        pyq(3, "answer_key", needs_figure=True),
                    ]
                )
            ],
            "blind_solve": [
                BlindSolve(
                    answers=[
                        SolvedAnswer(index=0, chosen_option=2, confident=True),
                        SolvedAnswer(index=1, chosen_option=2, confident=True),
                    ]
                )
            ],
        },
    )
    site = pdf_site(
        {
            "/robots.txt": (404, b""),
            "/2024.pdf": (200, b"%PDF-1.7 paper"),
            "/2024-key.pdf": (200, b"%PDF-1.7 key"),
        }
    )
    stats = import_pyqs(
        engine_conn,
        llm,
        site,
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=run_id,
        spend=Spend(5),
        embedder=None,
    )

    assert next(iter(stats.imports.values()))["referenceAdded"] == 2
    assert [c["purpose"] for c in llm.calls] == ["pyq_outline", "pyq_transcribe", "blind_solve"]
    # The queued collection was used, not a second one.
    assert conn.execute("SELECT count(*) FROM reference_collections").fetchone()[0] == 1
    status, found, added = conn.execute(
        "SELECT status, questions_found, questions_added FROM reference_collections"
    ).fetchone()
    assert (status, found, added) == ("DONE", 3, 2)
    rows = conn.execute(
        """SELECT number, stem_en, stem_as, correct_option, format::text, pattern, exam_paper_id::text
             FROM reference_questions ORDER BY number"""
    ).fetchall()
    official, model_key = rows
    assert official[1].startswith("In which year") and official[3] == 2  # key from the paper
    assert official[5] == "in which year" and official[6] == paper
    # Only what was printed: the English the model added is left out, its own key too.
    assert model_key[1] is None and model_key[2] == "অসমৰ প্ৰশ্ন?" and model_key[3] is None
    assert model_key[4] == "STATEMENT_BASED"
    # The draft keeps the translation and the format.
    draft = conn.execute(
        "SELECT payload FROM question_drafts WHERE payload->>'format' = 'STATEMENT_BASED'"
    ).fetchone()[0]
    assert draft["translations"]["en"]["stem"].startswith("In which year")


def test_a_failed_import_hands_the_paper_to_the_reference_job(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    seed_topics(conn)
    conn.execute(
        "INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url) VALUES (%s, %s, 2022, 'https://board.example/missing.pdf')",
        (str(uuid.uuid4()), paper),
    )
    conn.commit()
    import_pyqs(
        engine_conn,
        FakeLLM(lambda *_: None, {}),
        pdf_site({}),
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=str(uuid.uuid4()),
        spend=Spend(5),
        embedder=None,
    )
    assert conn.execute("SELECT status FROM pyq_imports").fetchone()[0] == "FAILED"
    # Its collection is pending again, and now the reference job's to read.
    assert conn.execute("SELECT status FROM reference_collections").fetchone()[0] == "PENDING"
    assert len(db.pending_reference_collections(engine_conn, 10)) == 1


def test_official_key_answers_become_verified_gk_facts(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    gk, history = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute("INSERT INTO subjects (id, code, name_en) VALUES (%s, 'GK', 'GK')", (gk,))
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'assam-history', 'History of Assam', 'gk/assam-history', 1)",
        (history, gk),
    )
    conn.execute(
        "INSERT INTO fact_entries (id, topic_id, statement_en) VALUES (%s, %s, 'Already known: the Ahoms ruled Assam for about six hundred years.')",
        (str(uuid.uuid4()), history),
    )
    import_id, run_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        """INSERT INTO pyq_imports (id, exam_paper_id, year, paper_url, answer_key_url)
           VALUES (%s, %s, 2023, 'https://board.example/2023.pdf', 'https://board.example/2023-key.pdf')""",
        (import_id, paper),
    )
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'import-pyqs', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()

    def keyed(number, fact, key_source="answer_key", can_change=False):
        q = pyq(number, key_source)
        return q.model_copy(update={"fact_en": fact, "fact_can_change": can_change})

    questions = [
        keyed(1, "The Battle of Saraighat was fought in 1671."),
        # Same fact again (another question): stored once.
        keyed(2, "The  Battle of Saraighat was fought in 1671."),
        # Already in the fact base.
        keyed(3, "Already known: the Ahoms ruled Assam for about six hundred years."),
        # Worked out by the model, not the key: no fact.
        keyed(4, "Lachit Borphukan led the Ahom army at Saraighat.", key_source="model"),
        # Can go out of date: no fact.
        keyed(5, "The current Governor of Assam is someone.", can_change=True),
    ]
    llm = FakeLLM(
        lambda *_: None,
        {
            "pyq_outline": [PaperOutline(total_questions=5, languages=["en"])],
            "pyq_transcribe": [PyqBatch(questions=questions)],
            "blind_solve": [
                BlindSolve(
                    answers=[
                        SolvedAnswer(index=i, chosen_option=2, confident=True) for i in range(5)
                    ]
                )
            ],
        },
    )
    site = pdf_site(
        {
            "/robots.txt": (404, b""),
            "/2023.pdf": (200, b"%PDF-1.7 paper"),
            "/2023-key.pdf": (200, b"%PDF-1.7 key"),
        }
    )
    stats = import_pyqs(
        engine_conn,
        llm,
        site,
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=run_id,
        spend=Spend(5),
        embedder=None,
    )
    assert stats.imports[import_id]["factsAdded"] == 1
    facts = conn.execute(
        "SELECT statement_en, source_url, verified_at IS NOT NULL, source_document_id IS NOT NULL "
        "FROM fact_entries ORDER BY created_at"
    ).fetchall()
    assert facts[1:] == [
        (
            "The Battle of Saraighat was fought in 1671.",
            "https://board.example/2023-key.pdf",
            True,
            True,
        )
    ]
    # The new fact unblocks GK generation for the topic.
    assert [f.statement_en for f in db.verified_facts(engine_conn, history)] == [
        "The Battle of Saraighat was fought in 1671."
    ]
