"""The browser fetcher against a local site, in real headless Chromium.

The site is served on 127.0.0.1, but the fetcher's resolver says "localhost" is public, so pages
load normally while 127.0.0.1 itself (used as the "internal service") is refused exactly as a
private address would be in production. The server's log proves refused requests never arrive.
"""

import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar

import pytest

from examprep_engine.browser import BrowserFetcher, BrowserSession
from examprep_engine.fetch import Fetcher, FetchError

PUBLIC = "93.184.216.34"


def resolver(host):
    return [PUBLIC] if host == "localhost" else ["127.0.0.1"]


class Site(BaseHTTPRequestHandler):
    log: ClassVar[list[str]] = []
    port = 0

    def do_GET(self):
        Site.log.append(self.path)
        internal = f"http://127.0.0.1:{Site.port}/secret"
        pages = {
            "/robots.txt": (200, "text/plain", "User-agent: *\nDisallow: /private\n"),
            "/app": (
                200,
                "text/html",
                f"""<html><body><h1>Notices</h1><div id="list">loading</div><script>
                fetch('/api/notices').then(r => r.text())
                  .then(t => document.getElementById('list').innerHTML = t);
                fetch('{internal}').catch(() => {{}});
                </script><img src="/logo.png"></body></html>""",
            ),
            "/api/notices": (
                200,
                "text/html",
                '<a href="/files/advt-2026.pdf">Advertisement: Constable 2026</a>',
            ),
            "/files/advt-2026.pdf": (200, "application/pdf", "%PDF-1.7 advertisement"),
            "/private/page": (200, "text/html", "<p>private</p>"),
            "/secret": (200, "text/plain", "SECRET"),
        }
        if self.path == "/moved":
            self.send_response(301)
            self.send_header("Location", "/app")
            self.end_headers()
            return
        if self.path == "/hop":
            self.send_response(302)
            self.send_header("Location", internal)
            self.end_headers()
            return
        status, kind, body = pages.get(self.path, (404, "text/plain", "missing"))
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(body.encode())

    def log_message(self, *_):
        pass


@pytest.fixture(scope="module")
def site():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    Site.port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://localhost:{Site.port}"
    server.shutdown()


@pytest.fixture(scope="module")
def session():
    with BrowserSession(None) as session:
        try:
            session.browser()
        except FetchError as error:
            if os.environ.get("CI"):
                raise
            pytest.skip(f"Chromium not installed ({error}): uv run playwright install chromium")
        yield session


@pytest.fixture
def fetcher(session):
    Site.log.clear()
    return BrowserFetcher(Fetcher(resolver=resolver), session.browser(), resolver=resolver)


def test_renders_script_content_and_refuses_internal_requests(site, fetcher):
    page = fetcher.fetch(f"{site}/app")
    assert page.kind == "HTML"
    assert b"Advertisement: Constable 2026" in page.body  # loaded by the page's script
    assert fetcher.refused == [f"http://127.0.0.1:{Site.port}/secret"]
    assert "/secret" not in Site.log
    assert "/logo.png" not in Site.log  # images are never loaded


def test_each_redirect_hop_is_checked(site, fetcher):
    with pytest.raises(FetchError):
        fetcher.fetch(f"{site}/hop")
    assert f"http://127.0.0.1:{Site.port}/secret" in fetcher.refused
    assert "/hop" in Site.log and "/secret" not in Site.log


def test_safe_redirects_are_followed_and_the_final_url_kept(site, fetcher):
    page = fetcher.fetch(f"{site}/moved")
    assert page.url == f"{site}/app"
    assert b"Advertisement: Constable 2026" in page.body


def test_robots_and_unsafe_urls_are_refused_before_loading(site, fetcher):
    with pytest.raises(FetchError, match="robots"):
        fetcher.fetch(f"{site}/private/page")
    with pytest.raises(FetchError, match="non-public"):
        fetcher.fetch(f"http://127.0.0.1:{Site.port}/app")
    assert "/private/page" not in Site.log and "/app" not in Site.log


def test_files_are_fetched_plainly(site, fetcher):
    document = fetcher.fetch(f"{site}/files/advt-2026.pdf")
    assert document.kind == "PDF" and document.body.startswith(b"%PDF")


def test_missing_pages_fail(site, fetcher):
    with pytest.raises(FetchError, match="not found"):
        fetcher.fetch(f"{site}/nowhere")
