"""Embedding helpers and the Voyage client (HTTP mocked)."""

import json

import httpx
import pytest

from examprep_engine.embeddings import (
    DIMENSIONS,
    VoyageEmbedder,
    cosine,
    question_text,
    to_vector,
)


def test_helpers():
    assert cosine([1, 0], [1, 0]) == 1.0
    assert cosine([1, 0], [0, 1]) == 0.0
    assert cosine([0, 0], [1, 1]) == 0.0
    assert to_vector([0.5, -1.0, 1e-9]) == "[0.5,-1,1e-09]"
    payload = {"translations": {"en": {"stem": " What is 2+2? ", "options": ["3", " 4"]}}}
    assert question_text(payload) == "What is 2+2?\nOptions: 3 | 4"


def voyage(handler):
    return VoyageEmbedder("key", "voyage-4", httpx.Client(transport=httpx.MockTransport(handler)))


def test_voyage_request_and_order():
    seen = []

    def handler(request):
        body = json.loads(request.content)
        seen.append((request.headers["authorization"], body))
        rows = [
            {"index": i, "embedding": [float(i)] * DIMENSIONS} for i in range(len(body["input"]))
        ]
        return httpx.Response(200, json={"data": rows[::-1], "usage": {"total_tokens": 7}})

    embedder = voyage(handler)
    vectors = embedder.embed(["a", "b"])
    assert [v[0] for v in vectors] == [0.0, 1.0]  # back in input order
    auth, body = seen[0]
    assert auth == "Bearer key"
    assert body == {
        "input": ["a", "b"],
        "model": "voyage-4",
        "input_type": "document",
        "output_dimension": 1024,
    }
    assert embedder.tokens == 7


def test_voyage_batches_and_retries(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda _: None)
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429)
        size = len(json.loads(request.content)["input"])
        rows = [{"index": i, "embedding": [1.0] * DIMENSIONS} for i in range(size)]
        return httpx.Response(200, json={"data": rows})

    assert len(voyage(handler).embed([str(i) for i in range(70)])) == 70
    assert calls["n"] == 3  # one throttled, then two batches (64 + 6)


def test_voyage_refuses_wrong_widths():
    def handler(request):
        return httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0] * 512}]})

    with pytest.raises(ValueError):
        voyage(handler).embed(["a"])


def test_voyage_client_errors_are_not_retried():
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        return httpx.Response(401)

    with pytest.raises(httpx.HTTPStatusError):
        voyage(handler).embed(["a"])
    assert calls["n"] == 1
