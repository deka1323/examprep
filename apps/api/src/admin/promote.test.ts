import { describe, expect, it } from "vitest";

import { contentHash } from "./promote.ts";

describe("contentHash", () => {
  // Shared test vector: pipeline/tests/test_contract.py asserts the same hash, so the API and
  // the content engine always agree on what counts as a duplicate.
  it("matches the content engine's hash for the shared test vector", () => {
    const payload = {
      translations: {
        en: {
          stem: "  What is 25%  of ২০০ (two hundred)?\n",
          options: ["Fifty", "25", "  ৫০ ", "100"],
        },
      },
    };
    expect(contentHash(payload as never)).toBe(
      "eedc185def4f6692f054d236a0c9ab4d6a9fe228be2d3f14a45189a06fa2258f",
    );
  });

  it("ignores case, spacing and option order", () => {
    const a = { translations: { en: { stem: "A b", options: ["x", "y"] } } };
    const b = { translations: { en: { stem: " a   B ", options: ["Y", "X"] } } };
    expect(contentHash(a as never)).toBe(contentHash(b as never));
  });
});
