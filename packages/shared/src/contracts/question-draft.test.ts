import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { questionDraftJsonSchema, questionDraftPayloadSchema } from "./question-draft.ts";

const valid = {
  format: "SINGLE_CHOICE",
  difficulty: "EASY",
  topicPaths: ["maths/percentage"],
  correctOption: 1,
  translations: {
    en: {
      stem: "What is 25% of 200?",
      options: ["25", "50", "75", "100"],
      explanation: "200 × 0.25 = 50",
    },
    as: { stem: "২০০ৰ ২৫% কিমান?", options: ["২৫", "৫০", "৭৫", "১০০"] },
  },
};

describe("question draft contract", () => {
  it("accepts a valid draft", () => {
    expect(questionDraftPayloadSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a key pointing past the options and mismatched translations", () => {
    const result = questionDraftPayloadSchema.safeParse({
      ...valid,
      correctOption: 4,
      translations: { ...valid.translations, as: { stem: "x", options: ["a", "b"] } },
    });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((issue) => issue.path.join(".")) ?? [];
    expect(paths).toContain("correctOption");
    expect(paths).toContain("translations.as.options");
  });

  it("rejects duplicate options", () => {
    const result = questionDraftPayloadSchema.safeParse({
      ...valid,
      translations: { en: { stem: "x", options: ["50", " 50", "75", "100"] } },
    });
    expect(result.success).toBe(false);
  });

  it("the committed JSON Schema matches the zod schema (run: pnpm --filter @examprep/shared contracts)", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../contracts/question-draft.schema.json", import.meta.url), "utf8"),
    );
    expect(committed).toEqual(questionDraftJsonSchema());
  });
});
