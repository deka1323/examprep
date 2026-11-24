"""Shared handling of question papers for the transcription jobs (previous-year papers and the
reference library).

Official Assam papers run to 70+ pages: every question is printed in English, Assamese, Bengali,
Bodo and Hindi. Sending the whole paper with every batch of 25 questions is slow and costly, so the
outline step also reports the page each question starts on, and each batch gets only its pages.
When that page map is missing or doesn't make sense, the batch gets the whole paper, which the
model client caches after the first call.
"""

import io
import itertools
import logging

from pypdf import PdfReader, PdfWriter

from .llm import Document

log = logging.getLogger(__name__)


def page_count(document: Document) -> int | None:
    if document.kind != "pdf":
        return None
    assert isinstance(document.data, bytes)
    try:
        return len(PdfReader(io.BytesIO(document.data)).pages)
    except Exception:
        log.warning("could not read the page count of a PDF", exc_info=True)
        return None


def pages_for_batch(
    question_pages: list[int] | None, total_pages: int | None, first: int, last: int
) -> tuple[int, int] | None:
    """The 1-based page range holding questions first..last, or None to send the whole paper.

    `question_pages[n - 1]` is the page question n starts on. The range runs from the page of
    `first` to the page where question `last + 1` starts (a question can run onto it)."""
    if not question_pages or total_pages is None or last > len(question_pages):
        return None
    if any(not 1 <= page <= total_pages for page in question_pages):
        return None
    if any(later < earlier for earlier, later in itertools.pairwise(question_pages)):
        return None
    start = question_pages[first - 1]
    end = question_pages[last] if last < len(question_pages) else total_pages
    if end - start + 1 >= total_pages:
        return None
    return start, end


def subset(document: Document, start: int, end: int) -> Document:
    """Pages start..end (1-based, inclusive) of a PDF, as a new PDF document."""
    assert document.kind == "pdf" and isinstance(document.data, bytes)
    reader = PdfReader(io.BytesIO(document.data))
    writer = PdfWriter()
    for index in range(start - 1, end):
        writer.add_page(reader.pages[index])
    out = io.BytesIO()
    writer.write(out)
    title = f"{document.title or 'Paper'}, pages {start}–{end}"
    return Document("pdf", out.getvalue(), title)


def batch_documents(
    paper: Document,
    rest: list[Document],
    question_pages: list[int] | None,
    total_pages: int | None,
    first: int,
    last: int,
) -> tuple[list[Document], str]:
    """The documents for one batch, and a note for the prompt saying which pages they are."""
    pages = pages_for_batch(question_pages, total_pages, first, last)
    if pages is None:
        return [paper, *rest], ""
    try:
        part = subset(paper, *pages)
    except Exception:
        log.warning("could not split the paper; sending it whole", exc_info=True)
        return [paper, *rest], ""
    return [part, *rest], (
        f"The first document is pages {pages[0]} to {pages[1]} of the paper, holding these "
        "questions; skip any other questions on those pages."
    )
