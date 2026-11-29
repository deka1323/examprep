import { describe, expect, it } from "vitest";

import {
  applyFloor,
  apportion,
  blendShares,
  coveringTopic,
  DEFAULT_OPTIONS,
  suggestWeights,
  yearWeights,
  type PastQuestion,
  type SyllabusSubjectInput,
} from "./weight-suggestion.ts";

const maths = (questionCount: number | null = null): SyllabusSubjectInput => ({
  subjectId: "maths",
  name: "Mathematics",
  questionCount,
  weightagePct: 50,
  topics: [
    {
      topicId: "pct",
      path: "maths/percentage",
      name: "Percentage",
      weight: 1,
      includeDescendants: true,
    },
    { topicId: "ratio", path: "maths/ratio", name: "Ratio", weight: 1, includeDescendants: true },
  ],
});
const gk = (questionCount: number | null = null): SyllabusSubjectInput => ({
  subjectId: "gk",
  name: "GK",
  questionCount,
  weightagePct: 50,
  topics: [
    {
      topicId: "hist",
      path: "gk/assam-history",
      name: "History",
      weight: 1,
      includeDescendants: false,
    },
  ],
});

function q(year: number, path: string | null, subjectId = path?.split("/")[0] ?? ""): PastQuestion {
  return {
    year,
    topic: path ? { path, name: path, subjectId, subjectName: subjectId } : null,
  };
}
const many = (n: number, year: number, path: string) =>
  Array.from({ length: n }, () => q(year, path));

describe("coveringTopic", () => {
  const topics = [
    { path: "maths/percentage", includeDescendants: true },
    { path: "maths/percentage/successive", includeDescendants: false },
    { path: "maths/ratio", includeDescendants: false },
  ];
  it("picks the deepest syllabus topic that covers the path", () => {
    expect(coveringTopic(topics, "maths/percentage/successive")?.path).toBe(
      "maths/percentage/successive",
    );
    expect(coveringTopic(topics, "maths/percentage/discount")?.path).toBe("maths/percentage");
  });
  it("does not reach into sub-topics a topic leaves out", () => {
    expect(coveringTopic(topics, "maths/ratio/compound")).toBeNull();
    expect(coveringTopic(topics, "maths/percentages")).toBeNull();
  });
});

describe("yearWeights", () => {
  it("weighs newer years more, about 50 / 30 / 20 for three", () => {
    const w = yearWeights([2022, 2025, 2024], 0.6);
    expect(w.get(2025)).toBeCloseTo(0.51, 2);
    expect(w.get(2024)).toBeCloseTo(0.31, 2);
    expect(w.get(2022)).toBeCloseTo(0.18, 2);
  });
});

describe("blendShares", () => {
  it("pulls a small sample towards the prior, less so as data grows", () => {
    const weights = yearWeights([2024], 0.6);
    const small = blendShares(new Map([[2024, [4, 0]]]), weights, [0.5, 0.5], 4);
    const large = blendShares(new Map([[2024, [40, 0]]]), weights, [0.5, 0.5], 4);
    expect(small[0]).toBeCloseTo(0.75); // 4 real at 100% + 4 imaginary at 50%
    expect(large[0]).toBeCloseTo(0.95);
  });
  it("keeps the prior when there is no data", () => {
    expect(blendShares(new Map(), new Map(), [0.3, 0.7], 4)).toEqual([0.3, 0.7]);
  });
});

describe("applyFloor and apportion", () => {
  it("lifts shares to the floor and keeps the sum at 1", () => {
    const shares = applyFloor([0.99, 0.01, 0], 0.05);
    expect(shares[1]).toBeCloseTo(0.05);
    expect(shares[2]).toBeCloseTo(0.05);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });
  it("splits a total into whole numbers that add up exactly", () => {
    expect(apportion([0.335, 0.335, 0.33], 100)).toEqual([34, 33, 33]);
    expect(apportion([1, 0, 0], 10, 1)).toEqual([8, 1, 1]);
  });
});

describe("suggestWeights", () => {
  it("moves topic weights towards what the papers asked", () => {
    const result = suggestWeights([maths(), gk()], 20, [
      ...many(9, 2024, "maths/percentage"),
      ...many(1, 2024, "maths/ratio"),
      ...many(10, 2024, "gk/assam-history"),
    ]);
    const [m] = result.subjects;
    expect(result.counted).toBe(20);
    // 10 real (90/10) + 4 imaginary (50/50) → 78.6% / 21.4%
    expect(m!.topics[0]!.suggestedWeight).toBeCloseTo(78.6, 1);
    expect(m!.topics[1]!.suggestedWeight).toBeCloseTo(21.4, 1);
    expect(m!.topics[0]!.significant).toBe(true);
    expect(m!.topics[0]!.byYear).toEqual({ 2024: 9 });
  });

  it("suggests subject counts only when the syllabus has none", () => {
    const papers = [...many(15, 2024, "maths/percentage"), ...many(5, 2024, "gk/assam-history")];
    const fresh = suggestWeights([maths(), gk()], 20, papers);
    expect(fresh.countsMode).toBe("suggested");
    // 20 real at 75/25 plus 4 imaginary at 50/50 → 70.8% → 14 of 20
    expect(fresh.subjects.map((s) => s.suggestedCount)).toEqual([14, 6]);

    const official = suggestWeights([maths(12), gk(8)], 20, papers);
    expect(official.countsMode).toBe("official");
    expect(official.subjects.map((s) => s.suggestedCount)).toEqual([12, 8]);

    const off = suggestWeights([maths(), gk()], 20, papers, {
      ...DEFAULT_OPTIONS,
      suggestCounts: false,
    });
    expect(off.countsMode).toBe("kept");
    expect(off.subjects.map((s) => s.suggestedCount)).toEqual([null, null]);
  });

  it("reports unclassified questions and those outside the syllabus without counting them", () => {
    const result = suggestWeights([maths(), gk()], 10, [
      q(2024, "maths/percentage"),
      q(2024, null),
      q(2024, "maths/algebra"),
      q(2024, "maths/algebra"),
      q(2024, "gk/assam-history/ahom"), // history leaves out its sub-topics
      q(2024, "english/grammar"),
    ]);
    expect(result.counted).toBe(1);
    expect(result.unclassified).toBe(1);
    expect(result.outside).toEqual([
      { subjectName: "maths", topicName: "maths/algebra", path: "maths/algebra", count: 2 },
      {
        subjectName: "gk",
        topicName: "gk/assam-history/ahom",
        path: "gk/assam-history/ahom",
        count: 1,
      },
      { subjectName: "english", topicName: "english/grammar", path: "english/grammar", count: 1 },
    ]);
  });

  it("keeps a topic no paper asked above the floor", () => {
    const result = suggestWeights([maths(), gk()], 200, [
      ...many(100, 2024, "maths/percentage"),
      ...many(100, 2024, "gk/assam-history"),
    ]);
    expect(result.subjects[0]!.topics[1]!.suggestedWeight).toBeGreaterThanOrEqual(2);
  });

  it("lets the newer paper lead when years disagree", () => {
    const result = suggestWeights([maths(), gk()], 20, [
      ...many(10, 2025, "maths/percentage"),
      ...many(10, 2024, "maths/ratio"),
      ...many(5, 2025, "gk/assam-history"),
      ...many(5, 2024, "gk/assam-history"),
    ]);
    const [pct, ratio] = result.subjects[0]!.topics;
    expect(pct!.suggestedWeight).toBeGreaterThan(ratio!.suggestedWeight);
    expect(result.years).toEqual([
      { year: 2025, questions: 15, weightPct: 62.5 },
      { year: 2024, questions: 15, weightPct: 37.5 },
    ]);
  });

  it("leaves a subject untouched when no past question fell in it", () => {
    const result = suggestWeights([maths(), gk()], 10, many(10, 2024, "maths/percentage"));
    const history = result.subjects[1]!;
    expect(history.hasData).toBe(false);
    expect(history.topics[0]!.suggestedWeight).toBe(1);
  });

  it("calls nothing significant when the papers match the syllabus", () => {
    const result = suggestWeights([maths(10), gk(10)], 20, [
      ...many(5, 2024, "maths/percentage"),
      ...many(5, 2024, "maths/ratio"),
      ...many(10, 2024, "gk/assam-history"),
    ]);
    expect(result.significantChanges).toBe(0);
  });
});
