"""A scripted stand-in for Claude: returns queued outputs per purpose and reports usage."""

from collections import defaultdict, deque
from typing import Any

from pydantic import BaseModel

from examprep_engine.llm import Document, Effort, LLMResult
from examprep_engine.pricing import Usage


class FakeLLM:
    def __init__(self, on_usage: Any, script: dict[str, list[BaseModel]]):
        self._on_usage = on_usage
        self._script: dict[str, deque[BaseModel]] = defaultdict(deque)
        for purpose, outputs in script.items():
            self._script[purpose].extend(outputs)
        self.calls: list[dict[str, Any]] = []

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
        self.calls.append(
            {
                "purpose": purpose,
                "user": user,
                "effort": effort,
                "system": system,
                "document": document,
            }
        )
        output = self._script[purpose].popleft()
        assert isinstance(output, output_type)
        usage = Usage(
            "claude-opus-5-5", input_tokens=2_000, output_tokens=1_000, cache_read_tokens=500
        )
        self._on_usage(purpose, usage)
        return LLMResult(output=output, usage=usage)
