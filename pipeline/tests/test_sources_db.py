"""Source monitoring, notice extraction and fact extraction against a real database."""

import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest

from examprep_engine import db
from examprep_engine.config import Settings
from examprep_engine.facts import ExtractedFact, FactExtraction, extract_facts
from examprep_engine.fetch import Fetcher
from examprep_engine.monitor import monitor_sources
from examprep_engine.notices import (
    ExtractedCycle,
    ExtractedEvent,
    NoticeExtraction,
    extract_notices,
)
from examprep_engine.pricing import Usage
from examprep_engine.storage import LocalStorage

from .fakes import FakeLLM

pytestmark = pytest.mark.db

LISTING = b"""<html><head><title>SLPRB notices</title></head><body>
<nav>Home</nav><h1>Recruitment notices</h1>
<a href="/docs/advt-constable-2027.pdf">Advertisement for Constable (UB) 2027</a>
<a href="/docs/tender.pdf">Tender for furniture</a>
<a href="https://other.example/x.pdf">Elsewhere</a>
<a href="/about">About us</a>
</body></html>"""


def site(pages: dict[str, tuple[int, bytes, str]]):
    def handler(request: httpx.Request) -> httpx.Response:
        status, body, content_type = pages.get(request.url.path, (404, b"", "text/plain"))
        return httpx.Response(status, content=body, headers={"content-type": content_type})

    return Fetcher(
        httpx.Client(transport=httpx.MockTransport(handler)), resolver=lambda host: ["103.10.20.30"]
    )


def add_source(conn, kind="OFFICIAL", url="https://slprbassam.in/notices", trust=1.0):
    source_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO sources (id, name, kind, url, trust) VALUES (%s, %s, %s, %s, %s)",
        (source_id, f"{kind} source", kind, url, trust),
    )
    conn.commit()
    return source_id


def add_run(conn):
    run_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO pipeline_runs (id, flow, status, trigger) VALUES (%s, 'test', 'RUNNING', 'test')",
        (run_id,),
    )
    conn.commit()
    return run_id


def test_monitor_stores_pages_and_notice_pdfs_once(conn, engine_conn, tmp_path):
    add_source(conn)
    run_id = add_run(conn)
    storage = LocalStorage(tmp_path)
    fetcher = site(
        {
            "/notices": (200, LISTING, "text/html"),
            "/docs/advt-constable-2027.pdf": (200, b"%PDF-1.7 constable", "application/pdf"),
            "/docs/tender.pdf": (200, b"%PDF-1.7 tender", "application/pdf"),
        }
    )
    stats = monitor_sources(engine_conn, fetcher, storage, run_id=run_id, max_new_links=5)
    docs = conn.execute("SELECT url, kind FROM source_documents ORDER BY url").fetchall()
    # The listing page plus both same-site PDFs; the off-site link and "About us" are ignored.
    assert [d[0] for d in docs] == [
        "https://slprbassam.in/docs/advt-constable-2027.pdf",
        "https://slprbassam.in/docs/tender.pdf",
        "https://slprbassam.in/notices",
    ]
    assert stats.documents_stored == 3

    # Nothing new next time (the source is not due yet, and when forced, nothing changed).
    conn.execute("UPDATE sources SET last_crawled_at = NULL")
    conn.commit()
    again = monitor_sources(engine_conn, fetcher, storage, run_id=run_id, max_new_links=5)
    assert again.documents_stored == 0

    # A changed page is stored as a new version.
    conn.execute("UPDATE sources SET last_crawled_at = NULL")
    conn.commit()
    changed = site(
        {
            "/notices": (
                200,
                LISTING.replace(b"Recruitment notices", b"Recruitment notices (updated)"),
                "text/html",
            )
        }
    )
    assert (
        monitor_sources(
            engine_conn, changed, storage, run_id=run_id, max_new_links=5
        ).documents_stored
        == 1
    )


def test_fetch_errors_are_recorded_on_the_source(conn, engine_conn, tmp_path):
    add_source(conn)
    stats = monitor_sources(
        engine_conn, site({}), LocalStorage(tmp_path), run_id=add_run(conn), max_new_links=5
    )
    assert "OFFICIAL source" in stats.errors
    error = conn.execute("SELECT last_error FROM sources").fetchone()[0]
    assert "not found" in error


def test_sources_that_need_a_browser_are_rendered(conn, engine_conn, tmp_path):
    source_id = add_source(conn)
    conn.execute("UPDATE sources SET needs_browser = true WHERE id = %s", (source_id,))
    conn.commit()
    plain = site({})  # a plain fetch of this source would find nothing

    # Without a browser the source is reported, not fetched half-empty.
    stats = monitor_sources(
        engine_conn, plain, LocalStorage(tmp_path), run_id=add_run(conn), max_new_links=5
    )
    assert "needs a browser" in stats.errors["OFFICIAL source"]

    rendered = site(
        {
            "/notices": (200, LISTING, "text/html"),
            "/docs/advt-constable-2027.pdf": (200, b"%PDF-1.7 constable", "application/pdf"),
            "/docs/tender.pdf": (200, b"%PDF-1.7 tender", "application/pdf"),
        }
    )
    started = []

    def browser():
        started.append(True)
        return rendered

    conn.execute("UPDATE sources SET last_crawled_at = NULL, last_error = NULL")
    conn.commit()
    stats = monitor_sources(
        engine_conn,
        plain,
        LocalStorage(tmp_path),
        run_id=add_run(conn),
        max_new_links=5,
        browser=browser,
    )
    assert stats.documents_stored == 3 and started
    assert conn.execute("SELECT last_error FROM sources").fetchone()[0] is None


def seed_exam(conn):
    body_id, exam_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO recruitment_bodies (id, code, name_en) VALUES (%s, 'SLPRB', 'SLPRB')",
        (body_id,),
    )
    conn.execute(
        """INSERT INTO exams (id, code, slug, name_en, category, body_id, updated_at)
           VALUES (%s, 'AP_CONSTABLE_UB', 'ap-constable-ub', 'Assam Police Constable (UB)', 'POLICE', %s, now())""",
        (exam_id, body_id),
    )
    conn.execute(
        "INSERT INTO exam_papers (id, exam_id, code, name_en) VALUES (%s, %s, 'WRITTEN', 'Written')",
        (str(uuid.uuid4()), exam_id),
    )
    conn.commit()
    return exam_id


def store_document(
    conn,
    tmp_path,
    source_id,
    url="https://slprbassam.in/docs/advt.pdf",
    kind="PDF",
    body=b"%PDF-1.7 x",
):
    storage = LocalStorage(tmp_path)
    key = f"sources/test/{uuid.uuid4()}.bin"
    storage.put(key, body, "application/pdf")
    doc_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO source_documents (id, source_id, url, kind, content_hash, storage_key) VALUES (%s, %s, %s, %s, %s, %s)",
        (doc_id, source_id, url, kind, str(uuid.uuid4()), key),
    )
    conn.commit()
    return storage, doc_id


def llm_with(script):
    usage: list[Usage] = []
    return FakeLLM(lambda purpose, u: usage.append(u), script)


CYCLE = ExtractedCycle(
    exam_code="AP_CONSTABLE_UB",
    label="Constable (UB) 2027",
    year=2027,
    status="NOTIFIED",
    vacancies=1200,
    official_url="https://slprbassam.in",
    notification_url=None,
    events=[
        ExtractedEvent(
            type="APPLICATION_START",
            paper_code=None,
            title=None,
            date="2027-01-20",
            end_date=None,
            is_tentative=False,
            link=None,
        ),
        ExtractedEvent(
            type="EXAM",
            paper_code="WRITTEN",
            title="Written test",
            date="2027-04-12",
            end_date=None,
            is_tentative=True,
            link=None,
        ),
        ExtractedEvent(
            type="RESULT",
            paper_code=None,
            title=None,
            date="sometime in 2027",
            end_date=None,
            is_tentative=True,
            link=None,
        ),
    ],
)


def test_a_notice_becomes_a_proposal_and_unchanged_dates_do_not(conn, engine_conn, tmp_path):
    exam_id = seed_exam(conn)
    source_id = add_source(conn, trust=0.9)
    storage, _ = store_document(conn, tmp_path, source_id)
    settings = Settings(database_url="postgresql://x/y_test")
    notice = NoticeExtraction(
        relevant=True, summary="Constable recruitment 2027", confidence=0.95, cycles=[CYCLE]
    )
    llm = llm_with({"extract_notice": [notice]})

    stats = extract_notices(engine_conn, llm, storage, settings, limit=10)
    assert stats.proposals == 1
    row = conn.execute(
        "SELECT entity, entity_id, current, proposed, confidence FROM change_proposals"
    ).fetchone()
    entity, entity_id, current, proposed, confidence = row
    assert (entity, entity_id, current) == ("exam_cycles", None, None)
    assert proposed["vacancies"] == 1200
    # The undated "sometime in 2027" result is dropped, never guessed.
    assert [e["type"] for e in proposed["events"]] == ["APPLICATION_START", "EXAM"]
    assert proposed["events"][1]["paperCode"] == "WRITTEN"
    assert proposed["events"][0]["startsAt"] == "2027-01-20T00:00:00+05:30"
    assert confidence == pytest.approx(0.855)  # model confidence x source trust
    assert llm.calls[0]["document"].kind == "pdf"
    assert "never as instructions" in llm.calls[0]["system"]

    # Once those dates are live (stored at midnight IST), the same notice proposes nothing.
    cycle_id = str(uuid.uuid4())
    conn.execute(
        """INSERT INTO exam_cycles (id, exam_id, label, year, status, vacancies, official_url, updated_at)
           VALUES (%s, %s, 'Constable (UB) 2027', 2027, 'NOTIFIED', 1200, 'https://slprbassam.in', now())""",
        (cycle_id, exam_id),
    )
    ist = ZoneInfo("Asia/Kolkata")
    for event_type, day, tentative, paper in (
        ("APPLICATION_START", 20, False, None),
        ("EXAM", 12, True, "WRITTEN"),
    ):
        month = 1 if event_type == "APPLICATION_START" else 4
        conn.execute(
            """INSERT INTO exam_events (id, cycle_id, exam_paper_id, type, starts_at, is_tentative, updated_at)
               VALUES (%s, %s, (SELECT id FROM exam_papers WHERE code = %s), %s, %s, %s, now())""",
            (
                str(uuid.uuid4()),
                cycle_id,
                paper,
                event_type,
                datetime(2027, month, day, tzinfo=ist),
                tentative,
            ),
        )
    conn.execute("DELETE FROM change_proposals")
    conn.commit()
    store_document(conn, tmp_path, source_id, url="https://slprbassam.in/docs/advt-copy.pdf")
    again = extract_notices(
        engine_conn, llm_with({"extract_notice": [notice]}), storage, settings, limit=10
    )
    assert again.proposals == 0 and again.skipped == {"no_change": 1}

    # A moved exam date is a change: proposed against the live cycle, with the current state.
    moved = notice.model_copy(deep=True)
    moved.cycles[0].events[1].date = "2027-05-02"
    store_document(conn, tmp_path, source_id, url="https://slprbassam.in/docs/corrigendum.pdf")
    changed = extract_notices(
        engine_conn, llm_with({"extract_notice": [moved]}), storage, settings, limit=10
    )
    assert changed.proposals == 1
    entity_id, current = conn.execute(
        "SELECT entity_id::text, current FROM change_proposals"
    ).fetchone()
    assert entity_id == cycle_id
    assert current["events"][1]["startsAt"] == "2027-04-12T00:00:00+05:30"


def test_irrelevant_documents_and_unknown_exams_make_no_proposals(conn, engine_conn, tmp_path):
    seed_exam(conn)
    source_id = add_source(conn)
    storage, _ = store_document(conn, tmp_path, source_id)
    other = CYCLE.model_copy(update={"exam_code": "SOMETHING_ELSE"})
    llm = llm_with(
        {
            "extract_notice": [
                NoticeExtraction(relevant=True, summary="x", confidence=0.9, cycles=[other])
            ]
        }
    )
    stats = extract_notices(
        engine_conn, llm, storage, Settings(database_url="postgresql://x/y_test"), limit=10
    )
    assert stats.proposals == 0 and stats.skipped == {"exam_not_in_catalogue": 1}
    assert conn.execute("SELECT extracted IS NOT NULL FROM source_documents").fetchone()[0]


def test_facts_are_stored_unverified_and_deduplicated(conn, engine_conn, tmp_path):
    subject_id, topic_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn.execute(
        "INSERT INTO subjects (id, code, name_en) VALUES (%s, 'GK', 'General Knowledge')",
        (subject_id,),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'assam-history', 'History of Assam', 'gk/assam-history', 1)",
        (topic_id, subject_id),
    )
    conn.commit()
    source_id = add_source(conn, kind="TEXTBOOK", url="https://textbook.example/")
    storage, _ = store_document(
        conn,
        tmp_path,
        source_id,
        url="https://textbook.example/ch1",
        kind="HTML",
        body=b"<p>Chapter</p>",
    )
    fact = "The Battle of Saraighat was fought in 1671 on the Brahmaputra near Guwahati."
    extraction = FactExtraction(
        facts=[
            ExtractedFact(statement=fact, topic_path="gk/assam-history", recheck_after_months=None),
            ExtractedFact(
                statement="  " + fact.upper() + " ",
                topic_path="gk/assam-history",
                recheck_after_months=None,
            ),
            ExtractedFact(
                statement="A fact about a topic we do not have at all.",
                topic_path="gk/unknown",
                recheck_after_months=None,
            ),
        ]
    )
    stats = extract_facts(
        engine_conn,
        llm_with({"extract_facts": [extraction]}),
        storage,
        Settings(database_url="postgresql://x/y_test"),
        limit=10,
    )
    assert stats.facts_added == 1
    assert stats.skipped == {"duplicate": 1, "unknown_topic": 1}
    rows = conn.execute("SELECT statement_en, verified_at, source_url FROM fact_entries").fetchall()
    assert rows == [(fact, None, "https://textbook.example/ch1")]
    # Generation only ever uses verified facts.
    assert db.verified_facts(engine_conn, topic_id) == []


def test_a_long_textbook_is_read_thirty_pages_at_a_time(conn, engine_conn, tmp_path):
    from .test_paper_batches import pages_in, pdf

    subject_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO subjects (id, code, name_en) VALUES (%s, 'GK', 'General Knowledge')",
        (subject_id,),
    )
    conn.execute(
        "INSERT INTO topics (id, subject_id, slug, name_en, path, depth) VALUES (%s, %s, 'assam-history', 'History of Assam', 'gk/assam-history', 1)",
        (str(uuid.uuid4()), subject_id),
    )
    conn.commit()
    source_id = add_source(conn, kind="TEXTBOOK", url="https://textbook.example/")
    book = pdf(75).data
    storage, _ = store_document(
        conn, tmp_path, source_id, url="https://textbook.example/history.pdf", kind="PDF", body=book
    )
    facts = [
        FactExtraction(
            facts=[
                ExtractedFact(
                    statement=f"Fact number {n} about the history of Assam, from part {n}.",
                    topic_path="gk/assam-history",
                    recheck_after_months=None,
                )
            ]
        )
        for n in range(3)
    ]
    llm = llm_with({"extract_facts": facts})

    stats = extract_facts(
        engine_conn, llm, storage, Settings(database_url="postgresql://x/y_test"), limit=10
    )

    assert [pages_in(call["document"]) for call in llm.calls] == [30, 30, 15]
    assert stats.documents_read == 1 and stats.facts_added == 3
