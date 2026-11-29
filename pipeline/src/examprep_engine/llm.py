"""The engine's only door to Claude: structured outputs, refusal fallback, usage reporting.

Everything else talks to the `LLM` protocol, so tests run with a fake and no network.
"""

import base64
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, Protocol, cast

import anthropic
from anthropic.types.beta import BetaMessageParam, BetaTextBlockParam
from anthropic.types.message_create_params import MessageCreateParamsNonStreaming
from anthropic.types.messages.batch_create_params import Request
from pydantic import BaseModel, ValidationError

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
        content = _user_content(user, document)
        response: Any = self._client.beta.messages.parse(
            model=self._model,
            max_tokens=max_tokens,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": effort},
            output_format=output_type,
            system=cast("list[BetaTextBlockParam]", _system(system)),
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


class BatchError(Exception):
    """A batch request came back errored, expired or canceled, or never finished in time."""


class BatchLLM:
    """Claude through the Message Batches API: half the price of the same request made directly,
    for work that can wait (the nightly and scheduled jobs).

    Each call is submitted as its own batch and waited for, so callers keep the same step-by-step
    flow (and the run budget is still checked before every call). Most batches end within minutes;
    a call that hasn't ended after `max_wait_s` is canceled and raises `BatchError`.

    Batches can't use server-side refusal fallbacks, so a declined request is sent again straight
    away through `interactive` (a `ClaudeLLM`), which has them.
    """

    def __init__(
        self,
        model: str,
        on_usage: UsageSink,
        interactive: "LLM",
        client: anthropic.Anthropic | None = None,
        *,
        poll_s: float = 15.0,
        max_wait_s: float = 6 * 3600,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self._model = model
        self._on_usage = on_usage
        self._interactive = interactive
        self._client = client or anthropic.Anthropic(max_retries=4)
        self._poll_s = poll_s
        self._max_wait_s = max_wait_s
        self._sleep = sleep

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
        params: dict[str, Any] = {
            "model": self._model,
            "max_tokens": max_tokens,
            # The same JSON schema `messages.parse` sends for this type.
            "output_config": {
                "effort": effort,
                "format": {
                    "type": "json_schema",
                    "schema": anthropic.transform_schema(output_type),
                },
            },
            "system": _system(system),
            "messages": [{"role": "user", "content": _user_content(user, document)}],
        }
        batch: Any = self._client.messages.batches.create(
            requests=[
                Request(custom_id="request", params=cast("MessageCreateParamsNonStreaming", params))
            ]
        )
        waited, delay = 0.0, self._poll_s
        while batch.processing_status != "ended":
            if waited >= self._max_wait_s:
                self._client.messages.batches.cancel(batch.id)
                raise BatchError(f"{purpose}: batch {batch.id} did not end within {waited:.0f}s")
            self._sleep(delay)
            waited += delay
            delay = min(delay * 1.5, 120.0)
            batch = self._client.messages.batches.retrieve(batch.id)

        result: Any = next(iter(self._client.messages.batches.results(batch.id)), None)
        if result is None or result.result.type != "succeeded":
            kind = "missing" if result is None else result.result.type
            detail = getattr(getattr(result, "result", None), "error", None)
            raise BatchError(f"{purpose}: batch {batch.id} request {kind} ({detail})")
        message = result.result.message
        usage = Usage(
            model=str(message.model),
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
            cache_read_tokens=message.usage.cache_read_input_tokens or 0,
            cache_write_tokens=message.usage.cache_creation_input_tokens or 0,
            is_batch=True,
        )
        self._on_usage(purpose, usage)
        if message.stop_reason == "refusal":
            # No fallbacks in batches: ask again directly, where they apply.
            return self._interactive.parse(
                purpose=purpose,
                system=system,
                user=user,
                output_type=output_type,
                effort=effort,
                max_tokens=max_tokens,
                document=document,
            )
        text = next((block.text for block in message.content if block.type == "text"), None)
        if text is None:
            raise EmptyOutputError(f"{purpose}: no output (stop_reason={message.stop_reason})")
        try:
            output = output_type.model_validate_json(text)
        except ValidationError as error:
            raise EmptyOutputError(
                f"{purpose}: output did not match the schema ({error})"
            ) from error
        return LLMResult(output=output, usage=usage)


def _system(system: str) -> list[dict[str, Any]]:
    """The system prompt, cached: it is identical across every call of a run."""
    return [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]


def _user_content(user: str, document: Document | list[Document] | None) -> list[dict[str, Any]]:
    content: list[dict[str, Any]] = []
    documents = document if isinstance(document, list) else [document] if document else []
    content.extend(_document_block(item) for item in documents)
    if content:
        # Cache the documents with the system prompt: a paper is read in several batches,
        # each with the same documents and only a different request after them.
        content[-1]["cache_control"] = {"type": "ephemeral"}
    content.append({"type": "text", "text": user})
    return content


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
