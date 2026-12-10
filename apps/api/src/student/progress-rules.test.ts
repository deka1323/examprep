import { describe, expect, it } from "vitest";

import {
  accuracy,
  change,
  likelyScore,
  readiness,
  topicCredit,
  topicStatus,
  trend,
  weightedShare,
} from "./progress-rules.ts";

describe("topics", () => {
  it("is completed after 15 attempted with at least 60% right", () => {
    expect(topicStatus({ attempted: 0, correct: 0, wrong: 0 })).toBe("NOT_STARTED");
    expect(topicStatus({ attempted: 14, correct: 14, wrong: 0 })).toBe("PRACTISING");
    expect(topicStatus({ attempted: 15, correct: 9, wrong: 6 })).toBe("COMPLETED");
    expect(topicStatus({ attempted: 15, correct: 8, wrong: 7 })).toBe("PRACTISING");
    expect(topicStatus({ attempted: 6, correct: 2, wrong: 4 })).toBe("WEAK");
    expect(topicStatus({ attempted: 4, correct: 0, wrong: 4 })).toBe("PRACTISING");
  });

  it("gives partial credit towards completion", () => {
    expect(topicCredit({ attempted: 0, correct: 0, wrong: 0 })).toBe(0);
    expect(topicCredit({ attempted: 15, correct: 12, wrong: 3 })).toBe(1);
    expect(topicCredit({ attempted: 30, correct: 9, wrong: 6 })).toBe(1);
    expect(topicCredit({ attempted: 6, correct: 3, wrong: 3 })).toBeCloseTo((6 / 15) * (0.5 / 0.6));
  });

  it("weights shares by topic weight and skips nothing", () => {
    const topics = [
      { weight: 3, done: 1 },
      { weight: 1, done: 0 },
    ];
    expect(weightedShare(topics, (t) => t.done)).toBe(0.75);
    expect(weightedShare([], () => 1)).toBe(0);
    expect(accuracy(0, 0)).toBeNull();
    expect(accuracy(3, 1)).toBe(0.75);
  });
});

describe("trend", () => {
  it("compares the later half of the period with the earlier half", () => {
    expect(trend([5, 5, 5, 10, 10, 10]).direction).toBe("UP");
    expect(trend([10, 10, 10, 5, 5, 5]).direction).toBe("DOWN");
    expect(trend([10, 10, 10, 10.5, 10, 10]).direction).toBe("FLAT");
    expect(trend([0, 0, 0, 0]).direction).toBe("FLAT");
    expect(trend([2, 4, 6, 8, 10, 12, 14])).toEqual({ earlier: 4, later: 12, direction: "UP" });
  });

  it("gives the change from the previous period", () => {
    expect(change(118, 100)).toBe(0.18);
    expect(change(5, 0)).toBeNull();
  });
});

describe("readiness", () => {
  const base = { coverage: 0.5, accuracy: 0.7, mockPercentile: 60, activeDays30: 24 };

  it("waits for 100 questions before giving a score", () => {
    expect(readiness({ ...base, attempted: 0 })).toMatchObject({
      score: null,
      label: "NOT_STARTED",
    });
    expect(readiness({ ...base, attempted: 40 })).toMatchObject({
      score: null,
      label: "BUILDING",
      needed: 60,
    });
  });

  it("weights coverage, accuracy, mocks and consistency", () => {
    const r = readiness({ ...base, attempted: 200 });
    // 50×.3 + 70×.35 + 60×.2 + 100×.15 = 66.5
    expect(r.score).toBe(67);
    expect(r.label).toBe("GETTING_THERE");
    expect(r.parts).toEqual({ coverage: 50, accuracy: 70, mocks: 60, consistency: 100 });
  });

  it("shares the mock weight when no mock was taken", () => {
    const r = readiness({ ...base, mockPercentile: null, attempted: 200 });
    // (50×.3 + 70×.35 + 100×.15) / .8 = 68.1
    expect(r.score).toBe(68);
    expect(r.parts.mocks).toBeNull();
  });
});

describe("likely score", () => {
  const pattern = { totalQuestions: 100, totalMarks: 100, negativeMarkPerWrong: 0.25 };
  const subject = (acc: number) => ({
    questionCount: 50,
    topics: [{ weight: 1, attempted: 100, correct: acc * 100, wrong: (1 - acc) * 100 }],
  });

  it("needs 100 answers", () => {
    expect(likelyScore(pattern, [subject(0.8)], 50)).toBeNull();
  });

  it("applies accuracy and negative marks, with a range that narrows", () => {
    // Each subject: 50 × (p − (1−p) × .25). 0.8 → 37.5, 0.6 → 25; expected 62.5.
    const early = likelyScore(pattern, [subject(0.8), subject(0.6)], 100)!;
    const late = likelyScore(pattern, [subject(0.8), subject(0.6)], 2500)!;
    expect(early.max).toBe(100);
    expect(early.low).toBeLessThan(62.5);
    expect(early.high).toBeGreaterThan(62.5);
    expect(late.high - late.low).toBeLessThan(early.high - early.low);
  });

  it("treats topics with few answers as guesses", () => {
    const fresh = {
      questionCount: 100,
      topics: [{ weight: 1, attempted: 0, correct: 0, wrong: 0 }],
    };
    const r = likelyScore(pattern, [fresh], 10_000)!;
    // 100 × (.25 − .75 × .25) = 6.25
    expect(Math.abs((r.low + r.high) / 2 - 6.25)).toBeLessThanOrEqual(0.5);
  });
});
