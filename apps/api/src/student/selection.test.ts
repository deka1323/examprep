import { describe, expect, it } from "vitest";

import { fillMix, gameMix, type GameCandidate } from "./selection.ts";

const some = (difficulty: GameCandidate["difficulty"], n: number, seenBy = 0): GameCandidate[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${difficulty}-${seenBy}-${i}`, difficulty, seenBy }));
const levels = (picked: GameCandidate[]) => picked.map((q) => q.difficulty[0]).join("");

describe("a group game's questions", () => {
  it("splits every game size the app offers", () => {
    expect([5, 10, 15, 20].map((n) => Object.values(gameMix(n)))).toEqual([
      [2, 2, 1],
      [4, 4, 2],
      [6, 6, 3],
      [8, 8, 4],
    ]);
  });

  it("keeps the mix, easiest first", () => {
    const bank = [...some("HARD", 20), ...some("EASY", 20), ...some("MEDIUM", 20)];
    expect(levels(fillMix(bank, 10))).toBe("EEEEMMMMHH");
  });

  it("tops up a level that runs short from the others", () => {
    expect(levels(fillMix([...some("EASY", 20), ...some("MEDIUM", 1)], 10))).toBe("EEEEEEEEEM");
  });

  it("uses up questions nobody has met before any that somebody has", () => {
    const picked = fillMix([...some("EASY", 9), ...some("HARD", 5, 1), ...some("EASY", 5, 2)], 10);
    expect(picked.filter((q) => q.seenBy === 0)).toHaveLength(9);
    expect(picked.filter((q) => q.seenBy > 0).map((q) => q.id)).toEqual(["HARD-1-0"]);
  });

  it("gives what there is when the bank is small", () => {
    expect(fillMix(some("EASY", 4), 10)).toHaveLength(4);
  });
});
