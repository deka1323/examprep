import { describe, expect, it } from "vitest";

import { dailyGoalFor, DEFAULT_TIERS } from "./access.ts";

describe("dailyGoalFor", () => {
  it("uses the plan's daily limit on Basic", () => {
    expect(dailyGoalFor(DEFAULT_TIERS.FREE, 30)).toBe(15);
    expect(dailyGoalFor(DEFAULT_TIERS.FREE, undefined)).toBe(15);
  });

  it("keeps a smaller goal the student chose", () => {
    expect(dailyGoalFor(DEFAULT_TIERS.FREE, 10)).toBe(10);
  });

  it("uses the student's own goal when the plan has no limit", () => {
    expect(dailyGoalFor(DEFAULT_TIERS.PRO, 50)).toBe(50);
    expect(dailyGoalFor(DEFAULT_TIERS.PRO, null)).toBe(30);
  });
});
