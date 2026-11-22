"""Watches sources for new or changed documents.

For each source that is due: fetch the page; if its readable text changed, store the new
version. On HTML pages, also follow links that look like notices (PDFs and pages whose link text
mentions recruitment, advertisements, admit cards, results…) on the same site, fetching each URL
the first time it is seen. Every stored document waits for the extractors (notices.py, facts.py).
"""

import hashlib
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

import psycopg

from . import db
from .fetch import Fetched, Fetcher, FetchError
from .html import parse_html, same_site
from .storage import Storage, document_key

log = logging.getLogger(__name__)

NOTICE_WORDS = re.compile(
    r"notification|advertisement|advt|recruitment|vacanc|admit|result|answer key|schedule"
    r"|syllabus|exam|corrigendum|notice|বিজ্ঞাপন|নিযুক্তি|পৰীক্ষা",
    re.IGNORECASE,
)


@dataclass
class MonitorStats:
    sources_checked: int = 0
    documents_stored: int = 0
    errors: dict[str, str] = field(default_factory=dict)

    def as_json(self) -> dict[str, Any]:
        return {
            "sourcesChecked": self.sources_checked,
            "documentsStored": self.documents_stored,
            "errors": self.errors,
        }


def content_hash(fetched: Fetched) -> str:
    """For HTML, the hash of the readable text, so session tokens, ads or timestamps in the
    markup don't count as changes; for files, the hash of the bytes."""
    if fetched.kind == "HTML":
        text = parse_html(fetched.body, fetched.url).text
        return hashlib.sha256(" ".join(text.split()).encode()).hexdigest()
    return hashlib.sha256(fetched.body).hexdigest()


def _store(
    conn: psycopg.Connection[dict[str, Any]],
    storage: Storage,
    run_id: str,
    source: db.Source,
    fetched: Fetched,
) -> bool:
    """Stores the document if this version is new. True when stored."""
    digest = content_hash(fetched)
    if db.document_known(conn, fetched.url, digest):
        return False
    key = document_key(fetched.body, fetched.kind)
    storage.put(key, fetched.body, fetched.content_type or "application/octet-stream")
    title = parse_html(fetched.body, fetched.url).title if fetched.kind == "HTML" else None
    db.insert_document(
        conn,
        source_id=source.id,
        run_id=run_id,
        url=fetched.url,
        kind=fetched.kind,
        content_hash=digest,
        storage_key=key,
        title=title,
    )
    return True


def notice_links(fetched: Fetched, source_url: str) -> list[str]:
    """Links on the page that look like notices, on the same site, in page order."""
    if fetched.kind != "HTML":
        return []
    seen: set[str] = set()
    links = []
    for link in parse_html(fetched.body, fetched.url).links:
        url = link.url.split("#")[0]
        if url in seen or url == fetched.url or not same_site(url, source_url):
            continue
        if url.lower().endswith(".pdf") or NOTICE_WORDS.search(link.text):
            seen.add(url)
            links.append(url)
    return links


class PageFetcher(Protocol):
    def fetch(self, url: str) -> Fetched: ...


def monitor_sources(
    conn: psycopg.Connection[dict[str, Any]],
    fetcher: Fetcher,
    storage: Storage,
    *,
    run_id: str,
    max_new_links: int,
    browser: Callable[[], PageFetcher] | None = None,
) -> MonitorStats:
    """`browser` makes the page fetcher for sources marked "needs browser" (started on first
    use); without it those sources are reported as errors rather than fetched half-empty."""
    stats = MonitorStats()
    for source in db.due_sources(conn):
        stats.sources_checked += 1
        stored = 0
        try:
            if source.needs_browser and browser is None:
                raise FetchError("this source needs a browser, which is not available")
            pages: PageFetcher = browser() if source.needs_browser and browser else fetcher
            page = pages.fetch(source.url)
            stored += _store(conn, storage, run_id, source, page)
            new_links = [
                url for url in notice_links(page, source.url) if not db.url_seen(conn, url)
            ]
            for url in new_links[:max_new_links]:
                try:
                    stored += _store(conn, storage, run_id, source, pages.fetch(url))
                except FetchError as error:
                    log.warning("source %s: %s", source.name, error)
            db.mark_source(conn, source.id, changed=stored > 0, error=None)
        except FetchError as error:
            stats.errors[source.name] = str(error)
            db.mark_source(conn, source.id, changed=False, error=str(error)[:1000])
        conn.commit()
        stats.documents_stored += stored
    return stats
