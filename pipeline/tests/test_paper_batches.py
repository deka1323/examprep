"""Reading long papers in batches: page ranges, PDF splitting and document caching."""

import io
from types import SimpleNamespace
from typing import Any

from pydantic import BaseModel
from pypdf import PdfReader, PdfWriter

from examprep_engine.llm import ClaudeLLM, Document
from examprep_engine.papers import batch_documents, page_count, pages_for_batch


def pdf(pages: int) -> Document:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=200, height=200)
    out = io.BytesIO()
    writer.write(out)
    return Document("pdf", out.getvalue(), "Paper-I / A")


def pages_in(document: Document) -> int:
    assert isinstance(document.data, bytes)
    return len(PdfReader(io.BytesIO(document.data)).pages)


def test_a_batch_runs_from_its_first_question_to_where_the_next_batch_starts():
    starts = [3, 3, 4, 5, 5, 6, 8, 9]  # questions 1..8 over a 10-page paper
    assert pages_for_batch(starts, 10, 1, 3) == (3, 5)  # question 4 starts on page 5
    assert pages_for_batch(starts, 10, 4, 6) == (5, 8)
    assert pages_for_batch(starts, 10, 7, 8) == (8, 10)  # the last batch runs to the end


def test_an_implausible_page_map_means_the_whole_paper():
    assert pages_for_batch(None, 10, 1, 3) is None
    assert pages_for_batch([1, 2], None, 1, 2) is None  # not a PDF
    assert pages_for_batch([1, 2, 3], 10, 1, 5) is None  # fewer entries than questions
    assert pages_for_batch([1, 12, 3], 10, 1, 2) is None  # beyond the last page
    assert pages_for_batch([1, 5, 3], 10, 1, 2) is None  # going backwards
    assert pages_for_batch([1, 1, 10], 10, 1, 3) is None  # the range is the whole paper anyway


def test_a_batch_gets_only_its_pages_and_the_other_documents_whole():
    paper, key = pdf(10), pdf(1)
    assert page_count(paper) == 10 and page_count(Document("text", "1. Q?")) is None

    documents, note = batch_documents(paper, [key], [3, 3, 4, 5, 5, 6, 8, 9], 10, 4, 6)

    part, rest = documents
    assert pages_in(part) == 4 and part.title == "Paper-I / A, pages 5–8"
    assert rest is key and "pages 5 to 8" in note

    documents, note = batch_documents(paper, [key], None, 10, 1, 3)
    assert documents == [paper, key] and note == ""


class Out(BaseModel):
    ok: bool


class FakeClient:
    def __init__(self) -> None:
        self.request: dict[str, Any] = {}
        self.beta = SimpleNamespace(messages=SimpleNamespace(parse=self.parse))

    def parse(self, **request: Any) -> Any:
        self.request = request
        usage = SimpleNamespace(
            input_tokens=10,
            output_tokens=5,
            cache_read_input_tokens=0,
            cache_creation_input_tokens=0,
        )
        return SimpleNamespace(
            model="claude-opus-5-5",
            usage=usage,
            stop_reason="end_turn",
            stop_details=None,
            parsed_output=Out(ok=True),
        )


def test_documents_are_cached_with_the_system_prompt():
    client = FakeClient()
    llm = ClaudeLLM("claude-opus-5-5", lambda *_: None, client)  # type: ignore[arg-type]

    llm.parse(
        purpose="t",
        system="s",
        user="Transcribe questions 1 to 25.",
        output_type=Out,
        effort="low",
        document=[pdf(2), pdf(1)],
    )

    paper, key, request = client.request["messages"][0]["content"]
    assert "cache_control" not in paper  # one breakpoint, after the last document
    assert key["cache_control"] == {"type": "ephemeral"}
    assert request == {"type": "text", "text": "Transcribe questions 1 to 25."}

    llm.parse(purpose="t", system="s", user="Hi", output_type=Out, effort="low")
    assert client.request["messages"][0]["content"] == [{"type": "text", "text": "Hi"}]
