import { describe, expect, it } from "vitest";

import { difficultyQuotas, testBlueprintConfigSchema } from "./test-blueprint.ts";

const section = {
  subjectId: "01970000-0000-7000-8000-000000000001",
  titleEn: "General Knowledge",
  questionCount: 50,
  marksPerQuestion: 1,
};

describe("test blueprint", () => {
  it("accepts a blueprint and fills defaults", () => {
    const config = testBlueprintConfigSchema.parse({
      sections: [section],
      durationMinutes: 120,
      difficultyMix: { EASY: 40, MEDIUM: 40, HARD: 20 },
    });
    expect(config.avoidRecentDays).toBe(90);
    expect(config.sections[0]!.negativeMark).toBe(0);
  });

  it("needs a mix that adds up to 100 and one section per subject", () => {
    const bad = testBlueprintConfigSchema.safeParse({
      sections: [section, section],
      durationMinutes: 60,
      difficultyMix: { EASY: 50, MEDIUM: 40, HARD: 20 },
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((issue) => issue.path.join("."))).toEqual(
      expect.arrayContaining(["difficultyMix", "sections"]),
    );
  });

  it("splits questions over the mix exactly", () => {
    expect(difficultyQuotas(50, { EASY: 40, MEDIUM: 40, HARD: 20 })).toEqual({
      EASY: 20,
      MEDIUM: 20,
      HARD: 10,
    });
    const odd = difficultyQuotas(7, { EASY: 33, MEDIUM: 33, HARD: 34 });
    expect(odd.EASY + odd.MEDIUM + odd.HARD).toBe(7);
  });
});
