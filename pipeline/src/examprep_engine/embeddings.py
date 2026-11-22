"""Semantic embeddings for near-duplicate detection.

Exact duplicates are caught by the content hash; embeddings catch the same question reworded
("What is 25% of 80?" vs "Find 25 per cent of 80."). The provider is pluggable: Voyage AI by
default, through its HTTP API. Vectors are 1024 wide to match the question_embeddings table, and
every row records its model, so vectors from different models are never compared.
"""

import math
from collections.abc import Sequence
from typing import Any, Protocol

import httpx
from tenacity import (
    retry,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential_jitter,
)

DIMENSIONS = 1024
VOYAGE_URL = "https://api.voyageai.com/v1/embeddings"
#: Texts per request (well under the provider's limits for question-sized texts).
BATCH = 64


class Embedder(Protocol):
    model: str

    def embed(self, texts: Sequence[str]) -> list[list[float]]: ...


def question_text(payload: dict[str, Any]) -> str:
    """What a question "says": its English stem and options. Both languages say the same, so
    one is enough, and English embeddings are the most reliable."""
    en = payload["translations"]["en"]
    return question_text_of(en["stem"], en["options"])


def question_text_of(stem: str, options: Sequence[str]) -> str:
    return stem.strip() + "\nOptions: " + " | ".join(o.strip() for o in options)


def cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norm if norm else 0.0


def to_vector(values: Sequence[float]) -> str:
    """pgvector's text form, for a %s::vector parameter."""
    return "[" + ",".join(f"{v:.7g}" for v in values) + "]"


def _retryable(error: BaseException) -> bool:
    if isinstance(error, httpx.HTTPStatusError):
        return error.response.status_code == 429 or error.response.status_code >= 500
    return isinstance(error, httpx.TransportError)


class VoyageEmbedder:
    def __init__(self, api_key: str, model: str, client: httpx.Client | None = None):
        self.model = model
        self._client = client or httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0))
        self._headers = {"Authorization": f"Bearer {api_key}"}
        self.tokens = 0

    def embed(self, texts: Sequence[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for start in range(0, len(texts), BATCH):
            vectors += self._request(list(texts[start : start + BATCH]))
        return vectors

    @retry(
        retry=retry_if_exception(_retryable),
        stop=stop_after_attempt(5),
        wait=wait_exponential_jitter(initial=1, max=30),
        reraise=True,
    )
    def _request(self, texts: list[str]) -> list[list[float]]:
        response = self._client.post(
            VOYAGE_URL,
            headers=self._headers,
            json={
                "input": texts,
                "model": self.model,
                # Questions are compared with questions (symmetric), so both sides are documents.
                "input_type": "document",
                "output_dimension": DIMENSIONS,
            },
        )
        response.raise_for_status()
        body = response.json()
        self.tokens += int(body.get("usage", {}).get("total_tokens", 0))
        rows = sorted(body["data"], key=lambda row: row["index"])
        vectors = [[float(v) for v in row["embedding"]] for row in rows]
        if len(vectors) != len(texts) or any(len(v) != DIMENSIONS for v in vectors):
            raise ValueError("embedding response does not match the request")
        return vectors
