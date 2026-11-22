"""Rendering pages that only show their content after JavaScript runs.

Some official sites (portals built as single-page apps) return an empty shell to a plain HTTP
fetch; sources marked "needs browser" in the admin are rendered in headless Chromium instead.
The browser obeys the same rules as the plain fetcher:

- robots.txt is checked first, and the same User-Agent is sent;
- every request the page makes (scripts, XHR, frames) passes through a guard that refuses
  non-http(s) URLs and hosts resolving to non-public addresses, so a page can never make the
  browser reach internal services. The guard follows redirects itself, checking each hop,
  because Chromium would otherwise follow them without asking;
- images, fonts and media are not loaded, service workers and WebSockets are blocked, and every
  response is size-capped.

In production the browser runs in its own container (playwright run-server) on a network of its
own, and the engine connects to it (BROWSER_WS_ENDPOINT); in development it is launched locally.
PDFs and other files linked from a rendered page are fetched by the plain fetcher.
"""

import logging
import re
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import Browser, Error, Playwright, Route, WebSocketRoute, sync_playwright

from .fetch import (
    MAX_REDIRECTS,
    USER_AGENT,
    Fetched,
    Fetcher,
    FetchError,
    Resolver,
    check_url,
    resolve,
)

log = logging.getLogger(__name__)

#: Resource types a notice page never needs.
SKIPPED_RESOURCES = {"image", "media", "font"}
#: Paths fetched as files, never rendered.
FILE_SUFFIXES = (".pdf", ".doc", ".docx", ".xls", ".xlsx", ".zip", ".jpg", ".jpeg", ".png")
MAX_RESPONSE_BYTES = 10 * 1024 * 1024
MAX_PAGE_BYTES = 5 * 1024 * 1024
NAVIGATION_TIMEOUT_MS = 30_000
#: Extra time for scripts to fetch the content after the load event.
SETTLE_TIMEOUT_MS = 10_000


class BrowserFetcher:
    """Fetches like `Fetcher`, rendering HTML pages in a browser."""

    def __init__(self, http: Fetcher, browser: Browser, resolver: Resolver = resolve):
        self._http = http
        self._browser = browser
        self._resolver = resolver
        #: URLs the guard refused during the last fetch (for logs and tests).
        self.refused: list[str] = []
        self._final_url: str | None = None

    def fetch(self, url: str) -> Fetched:
        if urlsplit(url).path.lower().endswith(FILE_SUFFIXES):
            return self._http.fetch(url)
        check_url(url, self._resolver)
        if not self._http.allowed_by_robots(url):
            raise FetchError(f"robots.txt disallows {url}")
        self.refused = []
        self._final_url = None
        context = self._browser.new_context(
            user_agent=USER_AGENT,
            service_workers="block",
            accept_downloads=False,
            java_script_enabled=True,
        )
        try:
            context.route("**/*", self._guard)
            context.route_web_socket(re.compile(".*"), self._refuse_socket)
            page = context.new_page()
            try:
                response = page.goto(url, wait_until="load", timeout=NAVIGATION_TIMEOUT_MS)
            except Error as error:
                raise FetchError(f"browser could not load {url}: {error.message[:200]}") from error
            if response is None:
                raise FetchError(f"browser got no response for {url}")
            if response.status == 404:
                raise FetchError(f"not found: {url}")
            if response.status >= 400:
                raise FetchError(f"HTTP {response.status} for {url}")
            content_type = response.headers.get("content-type", "")
            if "html" not in content_type.lower():
                # The URL turned out to be a file: fetch it plainly (each hop checked again).
                return self._http.fetch(self._final_url or url)
            try:
                page.wait_for_load_state("networkidle", timeout=SETTLE_TIMEOUT_MS)
            except Error:
                log.info("%s kept the network busy; using the page as it is", url)
            html = page.content().encode("utf-8")
            if len(html) > MAX_PAGE_BYTES:
                raise FetchError(f"{url} rendered to more than {MAX_PAGE_BYTES // 1024**2} MB")
            # Where the page really came from after redirects (links resolve against it).
            return Fetched(self._final_url or page.url, "text/html; charset=utf-8", "HTML", html)
        finally:
            context.close()

    def _guard(self, route: Route) -> None:
        request = route.request
        if request.resource_type in SKIPPED_RESOURCES:
            route.abort("blockedbyclient")
            return
        # Chromium follows a redirect it is handed without routing the next request, so the
        # guard follows every hop itself (checking each) and hands the browser only the final,
        # non-redirect response. The browser never makes an unchecked request.
        url = request.url
        for _ in range(MAX_REDIRECTS + 1):
            try:
                check_url(url, self._resolver)
            except FetchError as error:
                self.refused.append(url)
                log.info("browser request refused: %s", error)
                route.abort("blockedbyclient")
                return
            try:
                response = route.fetch(url=url, max_redirects=0, timeout=NAVIGATION_TIMEOUT_MS)
            except Error:
                route.abort("failed")
                return
            location = response.headers.get("location")
            if 300 <= response.status < 400 and location:
                if request.method != "GET":
                    route.abort("blockedbyclient")  # only plain GETs are followed
                    return
                url = urljoin(url, location)
                continue
            body = response.body()
            if len(body) > MAX_RESPONSE_BYTES:
                self.refused.append(url)
                route.abort("blockedbyclient")
                return
            if request.is_navigation_request() and request.frame.parent_frame is None:
                self._final_url = url
            route.fulfill(response=response, body=body)
            return
        self.refused.append(url)
        route.abort("blockedbyclient")  # too many redirects

    @staticmethod
    def _refuse_socket(socket: WebSocketRoute) -> None:
        socket.close(code=1008, reason="not allowed")


class BrowserSession:
    """A browser started on first use and closed at the end of a run, so runs whose sources
    need no browser never start one."""

    def __init__(self, ws_endpoint: str | None):
        self._ws_endpoint = ws_endpoint
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None

    def browser(self) -> Browser:
        if self._browser is None:
            self._playwright = sync_playwright().start()
            chromium = self._playwright.chromium
            try:
                self._browser = (
                    chromium.connect(self._ws_endpoint, timeout=30_000)
                    if self._ws_endpoint
                    else chromium.launch()
                )
            except Error as error:
                self.close()
                raise FetchError(f"browser unavailable: {error.message[:200]}") from error
        return self._browser

    def close(self) -> None:
        if self._browser is not None:
            self._browser.close()
            self._browser = None
        if self._playwright is not None:
            self._playwright.stop()
            self._playwright = None

    def __enter__(self) -> "BrowserSession":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()
