import { describe, expect, it } from "vitest";

import {
  cappedPoints,
  currentMastery,
  istDate,
  nextMastery,
  nextSrs,
  nextStreak,
  topicState,
  type Srs,
} from "./learning.ts";

const now = new Date("2026-11-23T06:00:00Z");
const fresh: Srs = { dueAt: null, intervalDays: 0, ease: 2.5, repetitions: 0 };
const days = (srs: Srs) => (srs.dueAt!.getTime() - now.getTime()) / 86_400_000;

describe("spaced repetition", () => {
  it("leaves confident correct answers out of revision", () => {
    expect(nextSrs(fresh, { correct: true, guessed: false, inRevision: false }, now)).toBe(fresh);
  });

  it("brings wrong answers back tomorrow and lowers their ease", () => {
    const next = nextSrs(fresh, { correct: false, guessed: false, inRevision: false }, now);
    expect(days(next)).toBe(1);
    expect(next.ease).toBeCloseTo(1.96);
  });

  it("schedules a guess even when it was right", () => {
    const next = nextSrs(fresh, { correct: true, guessed: true, inRevision: false }, now);
    expect(days(next)).toBe(1);
    expect(next.repetitions).toBe(1);
  });

  it("spaces out successful reviews, then graduates", () => {
    let srs = nextSrs(fresh, { correct: false, guessed: false, inRevision: false }, now);
    const intervals: number[] = [];
    for (let i = 0; i < 8 && srs.dueAt; i++) {
      srs = nextSrs(srs, { correct: true, guessed: false, inRevision: true }, now);
      if (srs.dueAt) intervals.push(days(srs));
    }
    expect(intervals.slice(0, 3)).toEqual([1, 3, intervals[2]]);
    expect(intervals[2]).toBeGreaterThan(3);
    expect(srs.dueAt).toBeNull(); // learned: out of the queue
  });
});

describe("mastery", () => {
  it("moves toward the level shown and decays without practice", () => {
    expect(nextMastery(0, { correct: true, difficulty: "HARD" })).toBe(0.15);
    expect(nextMastery(0.5, { correct: false, difficulty: "EASY" })).toBe(0.425);
    let m = 0;
    for (let i = 0; i < 50; i++) m = nextMastery(m, { correct: true, difficulty: "EASY" });
    expect(m).toBeLessThanOrEqual(0.7); // easy questions alone never reach "strong"
    const sixtyDaysAgo = new Date(now.getTime() - 60 * 86_400_000);
    expect(currentMastery(0.8, sixtyDaysAgo, now)).toBe(0.4);
  });

  it("labels topics", () => {
    expect(topicState({ answered: 0, mastery: 0 })).toBe("NOT_STARTED");
    expect(topicState({ answered: 12, mastery: 0.3 })).toBe("WEAK");
    expect(topicState({ answered: 3, mastery: 0.3 })).toBe("PRACTISING");
    expect(topicState({ answered: 40, mastery: 0.8 })).toBe("STRONG");
  });
});

describe("points and streaks", () => {
  it("caps points per day", () => {
    expect(cappedPoints(30, 0)).toBe(30);
    expect(cappedPoints(30, 490)).toBe(10);
    expect(cappedPoints(30, 600)).toBe(0);
  });

  it("uses Indian calendar days", () => {
    expect(istDate(new Date("2026-11-22T18:29:00Z"))).toBe("2026-11-22");
    expect(istDate(new Date("2026-11-22T18:31:00Z"))).toBe("2026-11-23");
  });

  it("grows, protects with freezes, and resets", () => {
    const base = { current: 4, longest: 6, freezes: 1, lastActive: "2026-11-20" };
    expect(nextStreak(base, "2026-11-20")).toBe(base);
    expect(nextStreak(base, "2026-11-21")).toMatchObject({ current: 5, freezes: 1 });
    expect(nextStreak(base, "2026-11-22")).toMatchObject({ current: 5, freezes: 0 });
    expect(nextStreak(base, "2026-11-25")).toMatchObject({ current: 1, longest: 6 });
    expect(nextStreak({ ...base, lastActive: null }, "2026-11-25")).toMatchObject({ current: 1 });
  });
});
