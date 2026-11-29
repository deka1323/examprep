"""Token prices for cost tracking (US$ per million tokens).

Update when Anthropic's prices change."""

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Price:
    input: Decimal
    output: Decimal
    cache_read: Decimal
    cache_write: Decimal  # 5-minute cache writes cost 1.25x input


PRICES: dict[str, Price] = {
    "claude-opus-5-5": Price(Decimal("4"), Decimal("20"), Decimal("0.20"), Decimal("5")),
    "claude-sonnet-5-5": Price(Decimal("2"), Decimal("10"), Decimal("0.10"), Decimal("2.5")),
    "claude-haiku-5-5": Price(Decimal("0.10"), Decimal("0.50"), Decimal("0.01"), Decimal("0.125")),
}

MILLION = Decimal(1_000_000)


@dataclass(frozen=True)
class Usage:
    model: str
    input_tokens: int
    output_tokens: int
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    #: Made through the Message Batches API, which bills every token at half price.
    is_batch: bool = False

    @property
    def cost_usd(self) -> Decimal:
        price = PRICES.get(self.model)
        if price is None:
            # Unknown model: count it at the most expensive known rate rather than as free.
            price = max(PRICES.values(), key=lambda p: p.output)
        cost = (
            self.input_tokens * price.input
            + self.output_tokens * price.output
            + self.cache_read_tokens * price.cache_read
            + self.cache_write_tokens * price.cache_write
        ) / MILLION
        return cost / 2 if self.is_batch else cost
