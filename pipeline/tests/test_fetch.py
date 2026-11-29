import ssl

import httpx
import pytest

from examprep_engine.fetch import Fetcher, FetchError, check_url
from examprep_engine.html import same_site

PUBLIC = {"slprbassam.in": ["103.10.20.30"], "evil.example": ["93.184.216.34"]}


def resolver(host: str) -> list[str]:
    return {
        **PUBLIC,
        "internal.example": ["10.0.0.5"],
        "postgres": ["172.18.0.3"],
        "metadata.example": ["169.254.169.254"],
        "localhost": ["127.0.0.1"],
        "v6local.example": ["::1"],
    }[host]


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "ftp://slprbassam.in/x",
        "http://internal.example/",
        "http://postgres:5432/",
        "http://metadata.example/latest/meta-data",
        "http://localhost/",
        "http://v6local.example/",
        "http://user:pass@slprbassam.in/",
    ],
)
def test_unsafe_urls_are_refused(url):
    with pytest.raises(FetchError):
        check_url(url, resolver)


def test_public_https_is_allowed():
    check_url("https://slprbassam.in/notices", resolver)


def make_fetcher(handler, **kwargs):
    return Fetcher(
        httpx.Client(transport=httpx.MockTransport(handler)), resolver=resolver, **kwargs
    )


def test_redirect_to_an_internal_host_is_refused():
    def handler(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(302, headers={"location": "http://internal.example/admin"})

    with pytest.raises(FetchError, match="non-public"):
        make_fetcher(handler).fetch("https://slprbassam.in/notices")


def test_robots_txt_is_honoured():
    def handler(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /private/")
        return httpx.Response(200, text="ok")

    fetcher = make_fetcher(handler)
    assert fetcher.fetch("https://slprbassam.in/public").body == b"ok"
    with pytest.raises(FetchError, match="robots"):
        fetcher.fetch("https://slprbassam.in/private/page")


def test_oversized_responses_are_refused():
    def handler(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=b"x" * 5000, headers={"content-type": "application/pdf"})

    with pytest.raises(FetchError, match="larger"):
        make_fetcher(handler, max_bytes=1000).fetch("https://slprbassam.in/big.pdf")


def test_same_site():
    assert same_site("https://slprbassam.in/a.pdf", "https://slprbassam.in/")
    assert same_site("https://www.slprbassam.in/a.pdf", "https://slprbassam.in/")
    assert same_site("https://docs.slprbassam.in/a.pdf", "https://www.slprbassam.in/")
    assert not same_site("https://evil.example/a.pdf", "https://slprbassam.in/")
    assert not same_site("https://slprbassam.in.evil.example/a.pdf", "https://slprbassam.in/")


def test_bundled_intermediates_complete_chains_without_relaxing_checks():
    from examprep_engine.fetch import tls_context

    context = tls_context()
    names = {
        dict(field[0] for field in cert["subject"]).get("commonName")
        for cert in context.get_ca_certs()
    }
    assert "RapidSSL TLS RSA CA G1" in names
    assert "DigiCert Global Root G2" in names  # certifi's roots are still the anchors
    assert context.check_hostname and context.verify_mode is ssl.CERT_REQUIRED


def test_a_network_or_tls_failure_is_a_fetch_error():
    def handler(request):
        raise httpx.ConnectError("certificate verify failed", request=request)

    fetcher = Fetcher(
        httpx.Client(transport=httpx.MockTransport(handler)), resolver=lambda host: PUBLIC[host]
    )
    with pytest.raises(FetchError, match="could not download"):
        fetcher.fetch("https://slprbassam.in/pdf/paper.pdf")
