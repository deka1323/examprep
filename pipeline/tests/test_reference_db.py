"""The reference library: collections become real questions, transcribed and classified."""

import uuid

import httpx
import pytest

from examprep_engine.bank_embeddings import embed_questions
from examprep_engine.config import Settings
from examprep_engine.fetch import Fetcher
from examprep_engine.generation import BudgetExceeded, Spend
from examprep_engine.reference import (
    ReferenceBatch,
    ReferenceItem,
    SourceOutline,
    import_references,
)
from examprep_engine.storage import LocalStorage

from .fakes import FakeEmbedder, FakeLLM
from .test_paper_batches import pages_in, pdf
from .test_papers_db import seed_paper, seed_topics

pytestmark = pytest.mark.db
SETTINGS = Settings(database_url="postgresql://x/y_test")

STATEMENTS_EN = (
    "Consider the following statements:\n1. The Ahoms ruled Assam for about 600 years.\n"
    "2. Sukaphaa founded the Ahom kingdom.\nWhich of the statements given above is/are correct?"
)
STATEMENTS_AS = (
    "তলৰ উক্তিসমূহ বিবেচনা কৰা:\n১. আহোমসকলে প্ৰায় ৬০০ বছৰ অসম শাসন কৰিছিল।\n"
    "২. চুকাফাই আহোম ৰাজ্য প্ৰতিষ্ঠা কৰিছিল।\nওপৰৰ কোনটো/কেইটা উক্তি শুদ্ধ?"
)


def site(pages):
    def handler(request):
        status, body, kind = pages.get(request.url.path, (404, b"", "text/plain"))
        return httpx.Response(status, content=body, headers={"content-type": kind})

    return Fetcher(
        httpx.Client(transport=httpx.MockTransport(handler)), resolver=lambda host: ["103.10.20.30"]
    )


def item(number, **overrides):
    values = {
        "number": number,
        "stem_en": STATEMENTS_EN,
        "options_en": ["1 only", "2 only", "Both 1 and 2", "Neither 1 nor 2"],
        "stem_as": STATEMENTS_AS,
        "options_as": ["কেৱল ১", "কেৱল ২", "১ আৰু ২ দুয়োটা", "১ বা ২ কোনোটোৱেই নহয়"],
        "correct_option": 2,
        "format": "STATEMENT_BASED",
        "topic_path": "gk/assam-history",
        "difficulty": "MEDIUM",
        "pattern": "which statements are correct",
        "needs_figure": False,
    }
    return ReferenceItem(**{**values, **overrides})


def add_collection(conn, paper=None, **fields):
    collection = str(uuid.uuid4())
    values = {
        "name": "Set",
        "kind": "OFFICIAL_PAPER",
        "rights": "OFFICIAL",
        "url": None,
        "text": None,
        "answer_key_url": None,
        "year": None,
        **fields,
    }
    conn.execute(
        """INSERT INTO reference_collections
                  (id, name, kind, rights, exam_paper_id, year, url, text, answer_key_url)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (
            collection,
            values["name"],
            values["kind"],
            values["rights"],
            paper,
            values["year"],
            values["url"],
            values["text"],
            values["answer_key_url"],
        ),
    )
    conn.commit()
    return collection


def run(engine_conn, llm, fetcher, tmp_path, spend=None, embedder=None):
    run_id = str(uuid.uuid4())
    engine_conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) "
        "VALUES (%s, 'import-references', 'RUNNING', 'test')",
        (run_id,),
    )
    engine_conn.commit()
    return import_references(
        engine_conn,
        llm,
        fetcher,
        LocalStorage(tmp_path),
        SETTINGS,
        run_id=run_id,
        spend=spend or Spend(5),
        embedder=embedder,
    )


def test_a_paper_is_transcribed_as_written_and_classified(conn, engine_conn, tmp_path):
    paper = seed_paper(conn)
    seed_topics(conn)
    collection = add_collection(
        conn,
        paper,
        year=2023,
        url="https://board.example/2023.pdf",
        answer_key_url="https://board.example/2023-key.pdf",
    )
    assamese_only = item(
        2,
        stem_en=None,
        options_en=None,
        stem_as="তলৰ কোনটো শব্দৰ অৰ্থ 'সাগৰ'?",
        options_as=["সমুদ্ৰ", "পৰ্বত", "নদী", "বন"],
        correct_option=7,  # out of range: dropped, never guessed
        format="SINGLE_CHOICE",
        topic_path="assamese/vocabulary",  # not in the tree: kept, unclassified
        pattern="synonym of the word",
    )
    llm = FakeLLM(
        lambda *_: None,
        {
            "reference_outline": [SourceOutline(total_questions=4, languages=["en", "as"])],
            "reference_transcribe": [
                ReferenceBatch(
                    questions=[
                        item(1),
                        assamese_only,
                        item(3, needs_figure=True),
                        item(4, options_as=["কেৱল ১", "কেৱল ২"]),  # languages disagree
                    ]
                )
            ],
        },
    )
    fetcher = site(
        {
            "/2023.pdf": (200, b"%PDF-1.7 paper", "application/pdf"),
            "/2023-key.pdf": (200, b"%PDF-1.7 key", "application/pdf"),
        }
    )
    embedder = FakeEmbedder()

    stats = run(engine_conn, llm, fetcher, tmp_path, embedder=embedder)

    summary = stats.collections[collection]
    assert summary["found"] == 4 and summary["added"] == 2 and summary["unclassified"] == 1
    assert summary["skipped"] == {"needs_figure": 1, "unusable": 1}
    assert len(llm.calls[0]["document"]) == 2  # paper and answer key
    assert "Exam paper: Exam / HS" in llm.calls[1]["user"] and "Year: 2023" in llm.calls[1]["user"]
    rows = conn.execute(
        """SELECT r.number, r.format::text, r.stem_en, r.stem_as, r.options_as, r.correct_option,
                  t.path, r.exam_paper_id::text, r.year, r.pattern,
                  r.embedding IS NOT NULL, r.embedding_model
             FROM reference_questions r LEFT JOIN topics t ON t.id = r.topic_id
            ORDER BY r.number"""
    ).fetchall()
    statements, synonym = rows
    assert statements[:2] == (1, "STATEMENT_BASED")
    assert statements[2] == STATEMENTS_EN and statements[3] == STATEMENTS_AS
    assert statements[5:9] == (2, "gk/assam-history", paper, 2023)
    assert statements[10:] == (True, "fake-embed-1")
    # Assamese only: no English invented, no topic forced, no answer guessed.
    assert synonym[2] is None and synonym[3] == "তলৰ কোনটো শব্দৰ অৰ্থ 'সাগৰ'?"
    assert synonym[4] == ["সমুদ্ৰ", "পৰ্বত", "নদী", "বন"]
    assert synonym[5] is None and synonym[6] is None and synonym[9] == "synonym of the word"
    status, found, added = conn.execute(
        "SELECT status, questions_found, questions_added FROM reference_collections"
    ).fetchone()
    assert (status, found, added) == ("DONE", 4, 2)


def test_pasted_text_is_read_and_repeats_are_kept_once(conn, engine_conn, tmp_path):
    seed_topics(conn)
    first = add_collection(conn, kind="TEACHER", rights="OWNED", text="1. Consider…")
    second = add_collection(conn, kind="COACHING", rights="STYLE_ONLY", text="Q1. Consider…")
    llm = FakeLLM(
        lambda *_: None,
        {
            "reference_outline": [
                SourceOutline(total_questions=1, languages=["en"]),
                SourceOutline(total_questions=1, languages=["en"]),
            ],
            # The same question in both sets, its options in another order.
            "reference_transcribe": [
                ReferenceBatch(questions=[item(1, stem_as=None, options_as=None)]),
                ReferenceBatch(
                    questions=[
                        item(
                            1,
                            stem_as=None,
                            options_as=None,
                            options_en=["Both 1 and 2", "1 only", "Neither 1 nor 2", "2 only"],
                        )
                    ]
                ),
            ],
        },
    )

    stats = run(engine_conn, llm, site({}), tmp_path)

    document = llm.calls[0]["document"][0]
    assert document.kind == "text" and document.data == "1. Consider…"
    assert "Source: teacher" in llm.calls[1]["user"]
    assert stats.collections[first]["added"] == 1
    assert stats.collections[second] == {
        "found": 1,
        "added": 0,
        "skipped": {"already_in_library": 1},
    }
    assert conn.execute("SELECT count(*) FROM reference_questions").fetchone()[0] == 1


def test_a_web_page_is_read_as_its_text(conn, engine_conn, tmp_path):
    seed_topics(conn)
    add_collection(conn, kind="PRACTICE_SITE", rights="STYLE_ONLY", url="https://quiz.example/gk")
    empty = add_collection(
        conn, kind="PRACTICE_SITE", rights="STYLE_ONLY", url="https://quiz.example/app"
    )
    page = (
        b"<html><head><title>Assam GK quiz</title><script>track()</script></head>"
        b"<body><nav>Home</nav><p>1. Who founded the Ahom kingdom?</p></body></html>"
    )
    llm = FakeLLM(
        lambda *_: None,
        {
            "reference_outline": [SourceOutline(total_questions=1, languages=["en"])],
            "reference_transcribe": [
                ReferenceBatch(questions=[item(1, stem_as=None, options_as=None)])
            ],
        },
    )
    fetcher = site(
        {
            "/gk": (200, page, "text/html; charset=utf-8"),
            "/app": (200, b"<html><body><script>render()</script></body></html>", "text/html"),
        }
    )

    run(engine_conn, llm, fetcher, tmp_path)

    document = llm.calls[0]["document"][0]
    assert document.kind == "text" and document.title == "Assam GK quiz"
    assert "Who founded the Ahom kingdom?" in document.data
    assert "track()" not in document.data and "Home" not in document.data
    status, error = conn.execute(
        "SELECT status, error FROM reference_collections WHERE id = %s", (empty,)
    ).fetchone()
    assert status == "FAILED" and "no readable text" in error


def test_out_of_budget_leaves_the_collection_to_resume(conn, engine_conn, tmp_path):
    seed_topics(conn)
    add_collection(conn, kind="TEACHER", rights="OWNED", text="1. …")
    with pytest.raises(BudgetExceeded):
        run(engine_conn, FakeLLM(lambda *_: None, {}), site({}), tmp_path, spend=Spend(0))
    assert conn.execute("SELECT status FROM reference_collections").fetchone()[0] == "PENDING"


def test_the_hourly_job_embeds_reference_questions_left_without_one(conn, engine_conn, tmp_path):
    seed_topics(conn)
    add_collection(conn, kind="TEACHER", rights="OWNED", text="1. …")
    llm = FakeLLM(
        lambda *_: None,
        {
            "reference_outline": [SourceOutline(total_questions=1, languages=["as"])],
            "reference_transcribe": [
                ReferenceBatch(questions=[item(1, stem_en=None, options_en=None)])
            ],
        },
    )
    run(engine_conn, llm, site({}), tmp_path)  # no embedder configured during the import

    result = embed_questions(engine_conn, FakeEmbedder(), limit=50)

    assert result["referencesEmbedded"] == 1
    model = conn.execute("SELECT embedding_model FROM reference_questions").fetchone()[0]
    assert model == "fake-embed-1"
    assert embed_questions(engine_conn, FakeEmbedder(), limit=50)["referencesEmbedded"] == 0


def test_a_long_paper_is_read_a_few_pages_per_batch(conn, engine_conn, tmp_path):
    seed_topics(conn)
    add_collection(conn, url="https://board.example/long.pdf")
    starts = [1 + (n - 1) // 2 for n in range(1, 31)]  # 30 questions, two to a page, 15 pages
    llm = FakeLLM(
        lambda *_: None,
        {
            "reference_outline": [
                SourceOutline(total_questions=30, languages=["en", "as"], question_pages=starts)
            ],
            "reference_transcribe": [
                ReferenceBatch(questions=[item(1)]),
                ReferenceBatch(questions=[item(26, stem_en="Another question?")]),
            ],
        },
    )
    paper = pdf(15).data
    fetcher = site({"/long.pdf": (200, paper, "application/pdf")})

    run(engine_conn, llm, fetcher, tmp_path)

    first, second = llm.calls[1], llm.calls[2]
    assert pages_in(first["document"][0]) == 13  # questions 1-25 run onto page 13 (question 26)
    assert "pages 1 to 13" in first["user"]
    assert pages_in(second["document"][0]) == 3  # questions 26-30: pages 13-15
    assert "pages 13 to 15" in second["user"]
