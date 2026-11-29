"""Polite, safe fetching of public pages and PDFs.

Safety: only http(s); every host (including each redirect hop) must resolve to public
addresses only, so a link on a crawled page can never make the engine reach internal services
(the database, Redis, cloud metadata); responses are size-capped. Politeness: a descriptive
User-Agent, robots.txt is honoured, and one request at a time.
"""

import ipaddress
import socket
import ssl
import urllib.robotparser
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import certifi
import httpx

USER_AGENT = "ExamprepBot/0.1 (exam notification monitor; contact via site operator)"
MAX_BYTES = 25 * 1024 * 1024
MAX_REDIRECTS = 5

Resolver = Callable[[str], list[str]]


class FetchError(Exception):
    pass


#: Intermediates some official sites omit from their TLS chain (see the file's header).
INTERMEDIATES = Path(__file__).parent / "certs" / "intermediates.pem"


def tls_context() -> ssl.SSLContext:
    """Normal verification against certifi's roots, plus the bundled intermediates so sites that
    send an incomplete chain still verify. Nothing is relaxed: hostnames and expiry are checked,
    and every chain must end at a trusted root."""
    context = ssl.create_default_context(cafile=certifi.where())
    context.load_verify_locations(cafile=str(INTERMEDIATES))
    return context


def resolve(host: str) -> list[str]:
    try:
        return sorted({str(info[4][0]) for info in socket.getaddrinfo(host, None)})
    except socket.gaierror as error:
        raise FetchError(f"cannot resolve {host}") from error


def check_url(url: str, resolver: Resolver = resolve) -> None:
    """Raises FetchError unless the URL is http(s) and its host is public."""
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"}:
        raise FetchError(f"scheme not allowed: {parts.scheme or '(none)'}")
    if not parts.hostname:
        raise FetchError("URL has no host")
    if parts.username or parts.password:
        raise FetchError("credentials in URLs are not allowed")
    for address in resolver(parts.hostname):
        ip = ipaddress.ip_address(address)
        if not ip.is_global:
            raise FetchError(f"{parts.hostname} resolves to a non-public address ({ip})")


def kind_of(content_type: str, url: str) -> str:
    content_type = content_type.split(";")[0].strip().lower()
    if content_type == "application/pdf" or urlsplit(url).path.lower().endswith(".pdf"):
        return "PDF"
    if content_type.startswith("image/"):
        return "IMAGE"
    return "HTML"


@dataclass(frozen=True)
class Fetched:
    url: str
    content_type: str
    kind: str
    body: bytes


class Fetcher:
    def __init__(
        self,
        client: httpx.Client | None = None,
        resolver: Resolver = resolve,
        max_bytes: int = MAX_BYTES,
    ):
        self._client = client or httpx.Client(
            timeout=httpx.Timeout(30.0, connect=10.0),
            headers={"User-Agent": USER_AGENT},
            verify=tls_context(),
        )
        self._resolver = resolver
        self._max_bytes = max_bytes
        self._robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}

    def allowed_by_robots(self, url: str) -> bool:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in self._robots:
            parser: urllib.robotparser.RobotFileParser | None = None
            try:
                response = self._get(f"{origin}/robots.txt", max_bytes=512 * 1024)
                if response is not None:
                    parser = urllib.robotparser.RobotFileParser()
                    parser.parse(response.body.decode("utf-8", "replace").splitlines())
            except FetchError:
                parser = None  # no readable robots.txt: allowed
            self._robots[origin] = parser
        parser = self._robots[origin]
        return parser is None or parser.can_fetch(USER_AGENT, url)

    def _get(self, url: str, max_bytes: int) -> Fetched | None:
        """GET with manual redirects (each hop re-checked). None on 404. Network and TLS
        failures become FetchError, so the caller records that one document as failed and
        carries on with the rest."""
        try:
            return self._get_following(url, max_bytes)
        except httpx.TransportError as error:
            raise FetchError(f"could not download {url}: {error}") from error

    def _get_following(self, url: str, max_bytes: int) -> Fetched | None:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            check_url(current, self._resolver)
            with self._client.stream("GET", current, follow_redirects=False) as response:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        raise FetchError(f"redirect without location from {current}")
                    current = urljoin(current, location)
                    continue
                if response.status_code == 404:
                    return None
                if response.status_code >= 400:
                    raise FetchError(f"HTTP {response.status_code} for {current}")
                chunks: list[bytes] = []
                size = 0
                for chunk in response.iter_bytes():
                    size += len(chunk)
                    if size > max_bytes:
                        raise FetchError(
                            f"{current} is larger than {max_bytes // (1024 * 1024)} MB"
                        )
                    chunks.append(chunk)
                content_type = response.headers.get("content-type", "")
                return Fetched(
                    current, content_type, kind_of(content_type, current), b"".join(chunks)
                )
        raise FetchError(f"too many redirects from {url}")

    def fetch(self, url: str) -> Fetched:
        if not self.allowed_by_robots(url):
            raise FetchError(f"robots.txt disallows {url}")
        fetched = self._get(url, self._max_bytes)
        if fetched is None:
            raise FetchError(f"not found: {url}")
        return fetched
