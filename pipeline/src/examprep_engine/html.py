"""Readable text and links from an HTML page."""

import re
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser

NOISE = "script, style, noscript, svg, iframe, form, nav, header, footer"


@dataclass(frozen=True)
class Link:
    url: str
    text: str


@dataclass(frozen=True)
class Page:
    title: str
    text: str
    links: list[Link]


def parse_html(body: bytes, base_url: str) -> Page:
    tree = LexborHTMLParser(body.decode("utf-8", "replace"))
    title_node = tree.css_first("title")
    title = title_node.text(strip=True)[:300] if title_node is not None else ""
    links: list[Link] = []
    for anchor in tree.css("a[href]"):
        href = anchor.attributes.get("href") or ""
        if href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        links.append(Link(urljoin(base_url, href), " ".join(anchor.text(separator=" ").split())))
    for node in tree.css(NOISE):
        node.decompose()
    body_node = tree.body or tree.root
    text = body_node.text(separator="\n") if body_node else ""
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    return Page(title=title, text=text, links=links)


def same_site(url: str, source_url: str) -> bool:
    """True for the source's host or its subdomains (and the parent domain of a www host)."""
    host = (urlsplit(url).hostname or "").lower()
    base = (urlsplit(source_url).hostname or "").lower().removeprefix("www.")
    return bool(host) and (host == base or host.endswith("." + base) or host == "www." + base)
