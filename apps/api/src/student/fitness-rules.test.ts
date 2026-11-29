import { describe, expect, it } from "vitest";

import {
  bestFor,
  daysBefore,
  isPlausible,
  milestoneProgress,
  MILESTONES,
  newMilestones,
  nextMilestones,
  readiness,
  standardRatio,
  weekStart,
  type FitnessRecord,
} from "./fitness-rules.ts";

const empty: FitnessRecord = {
  any: false,
  longest: {},
  efforts: {},
  week: {},
  today: {},
  best: {},
};
const byCode = (code: string) => MILESTONES.find((m) => m.code === code)!;

describe("plausibility", () => {
  it("accepts a normal run and flags a motorbike", () => {
    expect(
      isPlausible({ kind: "RUN", distanceM: 5000, movingSeconds: 1500, bestEfforts: null }),
    ).toBe(true);
    expect(
      isPlausible({ kind: "RUN", distanceM: 5000, movingSeconds: 400, bestEfforts: null }),
    ).toBe(false);
  });

  it("checks best efforts too, with some room for short sprints", () => {
    const run = { kind: "RUN" as const, distanceM: 3000, movingSeconds: 900 };
    expect(isPlausible({ ...run, bestEfforts: { "400": 60, "1600": 420 } })).toBe(true);
    expect(isPlausible({ ...run, bestEfforts: { "1600": 150 } })).toBe(false);
    // A best effort longer than the activity itself is invented.
    expect(isPlausible({ ...run, bestEfforts: { "5000": 1500 } })).toBe(false);
  });

  it("allows cycling speeds", () => {
    expect(
      isPlausible({ kind: "CYCLE", distanceM: 20000, movingSeconds: 2400, bestEfforts: null }),
    ).toBe(true);
  });
});

describe("milestones", () => {
  it("measures each kind of milestone", () => {
    const record: FitnessRecord = {
      any: true,
      longest: { RUN: 2500 },
      efforts: { "1600": 450 },
      week: { RUN: 10000 },
      today: { PULL_UPS: 15 },
      best: { LONG_JUMP: 360 },
    };
    expect(milestoneProgress(byCode("FIRST_WORKOUT"), record)).toBe(1);
    expect(milestoneProgress(byCode("RUN_5K"), record)).toBe(0.5);
    expect(milestoneProgress(byCode("RUN_1600_UNDER_8"), record)).toBe(1);
    expect(milestoneProgress(byCode("RUN_1600_UNDER_7"), record)).toBeCloseTo(420 / 450);
    expect(milestoneProgress(byCode("RUN_WEEK_20K"), record)).toBe(0.5);
    expect(milestoneProgress(byCode("PULL_UPS_DAY_20"), record)).toBe(0.75);
    expect(milestoneProgress(byCode("LONG_JUMP_3M"), record)).toBe(1);
    expect(milestoneProgress(byCode("LONG_JUMP_4M"), record)).toBe(0.9);
  });

  it("reports only milestones not reached before", () => {
    const record = { ...empty, any: true, today: { PULL_UPS: 12 } };
    expect(newMilestones(record, new Set())).toEqual(["FIRST_WORKOUT", "PULL_UPS_DAY_10"]);
    expect(newMilestones(record, new Set(["FIRST_WORKOUT", "PULL_UPS_DAY_10"]))).toEqual([]);
  });

  it("suggests the closest unfinished milestones first", () => {
    const next = nextMilestones({ ...empty, today: { PULL_UPS: 18 } }, new Set(), 2);
    expect(next[0]).toMatchObject({ code: "PULL_UPS_DAY_20", progress: 0.9 });
    expect(next).toHaveLength(2);
  });
});

describe("physical test readiness", () => {
  const run1600 = { kind: "RUN" as const, distanceM: 1600, maxSeconds: 420, minValue: null };
  const longJump = { kind: "LONG_JUMP" as const, distanceM: null, maxSeconds: null, minValue: 400 };

  it("uses the best effort at the distance, or a longer run's average pace", () => {
    const activities = [
      { kind: "RUN", distanceM: 3200, movingSeconds: 960, bestEfforts: null },
      { kind: "RUN", distanceM: 2000, movingSeconds: 700, bestEfforts: { "1600": 500 } },
      { kind: "WALK", distanceM: 5000, movingSeconds: 600, bestEfforts: null },
    ];
    // 3200 m in 960 s scales to 480 s for 1600 m, faster than the 500 s best effort.
    expect(bestFor(run1600, activities, {})).toBe(480);
    expect(bestFor(run1600, [], {})).toBeNull();
    expect(bestFor(longJump, [], { LONG_JUMP: 360 })).toBe(360);
  });

  it("scores each event and the whole test", () => {
    expect(standardRatio(run1600, 420)).toBe(1);
    expect(standardRatio(run1600, 480)).toBeCloseTo(0.875);
    expect(standardRatio(longJump, 360)).toBe(0.9);
    expect(standardRatio(longJump, null)).toBe(0);
    expect(readiness([1, 0.9, 0.5])).toBe(80);
    expect(readiness([])).toBe(0);
  });
});

describe("dates", () => {
  it("finds the Monday of the week and earlier days", () => {
    expect(weekStart("2026-11-29")).toBe("2026-11-23"); // a Sunday
    expect(weekStart("2026-11-23")).toBe("2026-11-23");
    expect(daysBefore("2026-12-01", 3)).toBe("2026-11-28");
  });
});
