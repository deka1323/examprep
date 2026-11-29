import { describe, expect, it } from "vitest";

import { inScope, interleave, mergeScopes, paperFactor } from "./feed.ts";
import type { ScopeTopic } from "./selection.ts";

const topic = (topicId: string, path: string, extra: Partial<ScopeTopic> = {}): ScopeTopic => ({
  topicId,
  path,
  weight: 1,
  maxDifficulty: "MEDIUM",
  includeDescendants: true,
  ...extra,
});

describe("feed scope", () => {
  it("matches a topic and, when allowed, its sub-topics", () => {
    const scope = [
      topic("a", "maths/percentage"),
      topic("b", "gk/assam", { includeDescendants: false }),
    ];
    expect(inScope("maths/percentage", scope)).toBe(true);
    expect(inScope("maths/percentage/discount", scope)).toBe(true);
    expect(inScope("maths/percentages", scope)).toBe(false);
    expect(inScope("gk/assam/rivers", scope)).toBe(false);
  });

  it("merges papers' scopes, adding weights and keeping the widest limits", () => {
    const merged = mergeScopes([
      { scope: [topic("a", "maths/percentage", { weight: 2 })], factor: 1.5 },
      {
        scope: [
          topic("a", "maths/percentage", {
            weight: 1,
            maxDifficulty: "HARD",
            includeDescendants: false,
          }),
          topic("c", "reasoning/coding"),
        ],
        factor: 1,
      },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.topicId === "a")).toMatchObject({
      weight: 4,
      maxDifficulty: "HARD",
      includeDescendants: true,
    });
  });

  it("weights the main exam and exams that are close", () => {
    expect(paperFactor({ isPrimary: false, daysLeft: null })).toBe(1);
    expect(paperFactor({ isPrimary: true, daysLeft: null })).toBe(1.5);
    expect(paperFactor({ isPrimary: false, daysLeft: 30 })).toBe(1.5);
    expect(paperFactor({ isPrimary: true, daysLeft: 100 })).toBeCloseTo(1.8);
    expect(paperFactor({ isPrimary: false, daysLeft: 400 })).toBe(1);
  });
});

describe("interleave", () => {
  it("never shows three in a row from one topic while others are left", () => {
    const items = ["a1", "a2", "a3", "a4", "b1", "c1"];
    const out = interleave(items, (id) => id[0]!);
    expect(out).toEqual(["a1", "a2", "b1", "a3", "a4", "c1"]);
  });

  it("keeps everything when only one topic is left", () => {
    expect(interleave(["a1", "a2", "a3"], (id) => id[0]!)).toEqual(["a1", "a2", "a3"]);
  });
});
