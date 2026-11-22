import { z } from "zod";

/**
 * How to assemble a mock test for a paper (test_blueprints.config): its sections, marking and
 * difficulty mix. Assembly picks published questions from the paper's syllabus topics for each
 * section, weighted by topic, avoiding questions used in the paper's recent tests.
 */
export const blueprintSectionSchema = z
  .object({
    subjectId: z.uuid(),
    titleEn: z.string().trim().min(2).max(120),
    titleAs: z.string().trim().min(1).max(120).nullable().default(null),
    questionCount: z.number().int().min(1).max(200),
    marksPerQuestion: z.number().min(0.25).max(10),
    negativeMark: z.number().min(0).max(5).default(0),
  })
  .strict();

export const testBlueprintConfigSchema = z
  .object({
    sections: z.array(blueprintSectionSchema).min(1).max(12),
    durationMinutes: z.number().int().min(5).max(300),
    /** Share of EASY / MEDIUM / HARD questions, in percent (total 100). */
    difficultyMix: z
      .object({
        EASY: z.number().int().min(0).max(100),
        MEDIUM: z.number().int().min(0).max(100),
        HARD: z.number().int().min(0).max(100),
      })
      .strict()
      .refine((mix) => mix.EASY + mix.MEDIUM + mix.HARD === 100, "must add up to 100"),
    /** Questions used in this paper's tests within this many days are not reused. */
    avoidRecentDays: z.number().int().min(0).max(730).default(90),
  })
  .strict()
  .superRefine((config, ctx) => {
    const subjects = config.sections.map((section) => section.subjectId);
    if (new Set(subjects).size !== subjects.length) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "each subject may appear in one section only",
      });
    }
  });

export type TestBlueprintConfig = z.infer<typeof testBlueprintConfigSchema>;
export type BlueprintSection = z.infer<typeof blueprintSectionSchema>;

/** Splits `count` questions over the difficulty mix, largest remainders first (sums exactly). */
export function difficultyQuotas(count: number, mix: TestBlueprintConfig["difficultyMix"]) {
  const levels = ["EASY", "MEDIUM", "HARD"] as const;
  const raw = levels.map((level) => (count * mix[level]) / 100);
  const quotas = raw.map(Math.floor);
  let left = count - quotas.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { index } of order) {
    if (left === 0) break;
    quotas[index]! += 1;
    left -= 1;
  }
  return Object.fromEntries(levels.map((level, index) => [level, quotas[index]!])) as Record<
    (typeof levels)[number],
    number
  >;
}
