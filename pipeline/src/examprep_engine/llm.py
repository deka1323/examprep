"""The engine's only door to Claude: structured outputs, refusal fallback, usage reporting.

Everything else talks to the `LLM` protocol, so tests run with a fake and no network.
"""

import base64
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, Protocol, cast

import anthropic
from anthropic.types.beta import BetaMessageParam
from pydantic import BaseModel

from .pricing import Usage

Effort = Literal["low", "medium", "high", "xhigh", "max"]


class RefusalError(Exception):
    """The model (and its fallback) declined the request."""


class EmptyOutputError(Exception):
    """The response carried no parsable output (e.g. cut off at max_tokens)."""


@dataclass(frozen=True)
class Document:
    """A document for the model to read: a PDF (bytes) or plain text (e.g. from a web page)."""

    kind: Literal["pdf", "text"]
    data: bytes | str
    title: str | None = None


@dataclass(frozen=True)
class LLMResult[T: BaseModel]:
    output: T
    usage: Usage


class LLM(Protocol):
    def parse[T: BaseModel](
        self,
        *,
        purpose: str,
        system: str,
        user: str,
        output_type: type[T],
        effort: Effort,
        max_tokens: int = 16_000,
        document: Document | list[Document] | None = None,
    ) -> LLMResult[T]: ...


UsageSink = Callable[[str, Usage], None]


class ClaudeLLM:
    """Claude through the Anthropic SDK.

    - Structured outputs (`messages.parse` with a Pydantic type): the response always matches the
      schema, so there is no free-text JSON parsing.
    - Adaptive thinking (the default on the configured model) with an explicit effort.
    - Server-side refusal fallback (`fallbacks: "default"`): a safety decline is retried on an
      appropriate model inside the same call; only a refusal of the whole chain raises.
    - The system prompt is cached: it is identical across every call of a run. Documents are
      cached too, so the batches that read one paper pay for it once.
    - Every call's token usage goes to `on_usage` for cost tracking and budgets.
    """

    def __init__(self, model: str, on_usage: UsageSink, client: anthropic.Anthropic | None = None):
        self._model = model
        self._on_usage = on_usage
        self._client = client or anthropic.Anthropic(max_retries=4)

    def parse[T: BaseModel](
        self,
        *,
        purpose: str,
        system: str,
        user: str,
        output_type: type[T],
        effort: Effort,
        max_tokens: int = 16_000,
        document: Document | list[Document] | None = None,
    ) -> LLMResult[T]:
        content: list[dict[str, Any]] = []
        documents = document if isinstance(document, list) else [document] if document else []
        content.extend(_document_block(item) for item in documents)
        if content:
            # Cache the documents with the system prompt: a paper is read in several batches,
            # each with the same documents and only a different request after them.
            content[-1]["cache_control"] = {"type": "ephemeral"}
        content.append({"type": "text", "text": user})
        response: Any = self._client.beta.messages.parse(
            model=self._model,
            max_tokens=max_tokens,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": effort},
            output_format=output_type,
            system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
            messages=cast("list[BetaMessageParam]", [{"role": "user", "content": content}]),
        )
        usage = Usage(
            model=str(response.model),
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            cache_read_tokens=response.usage.cache_read_input_tokens or 0,
            cache_write_tokens=response.usage.cache_creation_input_tokens or 0,
        )
        self._on_usage(purpose, usage)
        if response.stop_reason == "refusal":
            raise RefusalError(f"{purpose}: declined ({response.stop_details})")
        if response.parsed_output is None:
            raise EmptyOutputError(f"{purpose}: no output (stop_reason={response.stop_reason})")
        return LLMResult(output=response.parsed_output, usage=usage)


def _document_block(document: Document) -> dict[str, Any]:
    """A document content block, placed before the instructions."""
    if document.kind == "pdf":
        assert isinstance(document.data, bytes)
        source: dict[str, Any] = {
            "type": "base64",
            "media_type": "application/pdf",
            "data": base64.b64encode(document.data).decode("ascii"),
        }
    else:
        source = {"type": "text", "media_type": "text/plain", "data": str(document.data)}
    block: dict[str, Any] = {"type": "document", "source": source}
    if document.title:
        block["title"] = document.title[:500]
    return block
