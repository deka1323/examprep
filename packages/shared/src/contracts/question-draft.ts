import { z } from "zod";

/**
 * The question the content engine proposes (question_drafts.payload). Written by the Python
 * engine, read by the API's review and promote steps. The engine validates against the JSON
 * Schema exported from this file (contracts/question-draft.schema.json, kept in step by a test),
 * so the two sides can never drift apart silently.
 */

const text = z.string().trim().min(1);

export const draftTranslationSchema = z
  .object({
    stem: text.max(4000),
    options: z.array(text.max(600)).min(2).max(6),
    explanation: text.max(6000).optional(),
    /** Why each option is right or wrong, same order as options (null where nothing to add). */
    optionRationales: z.array(z.string().max(600).nullable()).min(2).max(6).optional(),
  })
  .strict();

export const questionDraftPayloadSchema = z
  .object({
    format: z.enum([
      "SINGLE_CHOICE",
      "STATEMENT_BASED",
      "ASSERTION_REASON",
      "MATCH_THE_FOLLOWING",
      "FIGURE_BASED",
    ]),
    difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
    /** Topic paths; the first is the primary topic (progress counts towards it). */
    topicPaths: z
      .array(z.string().regex(/^[a-z0-9-]+(\/[a-z0-9-]+)+$/))
      .min(1)
      .max(5),
    /** Zero-based index of the correct option, identical in every language. */
    correctOption: z.number().int().min(0).max(5),
    translations: z
      .object({ en: draftTranslationSchema, as: draftTranslationSchema.optional() })
      .strict(),
    isCurrentAffairs: z.boolean().default(false),
    /** ISO date after which the question is out of date (current affairs, changeable facts). */
    validUntil: z.iso.datetime({ offset: true }).optional(),
    sourceUrl: z.url().optional(),
    /** Fact-base entries the question was generated from (Assam GK must cite facts). */
    factIds: z.array(z.uuid()).max(10).optional(),
    /** Where the question comes from. Official previous-year questions show a "PYQ <year>" badge. */
    origin: z.enum(["GENERATED", "PYQ_OFFICIAL", "PYQ_ADAPTED"]).default("GENERATED"),
    /** For PYQs: the paper and year it appeared in. */
    pyq: z
      .object({ examPaperId: z.uuid(), year: z.number().int().min(1990).max(2100) })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((draft, ctx) => {
    if (draft.origin !== "GENERATED" && !draft.pyq) {
      ctx.addIssue({
        code: "custom",
        path: ["pyq"],
        message: "previous-year questions need their paper and year",
      });
    }
    const count = draft.translations.en.options.length;
    if (draft.correctOption >= count) {
      ctx.addIssue({ code: "custom", path: ["correctOption"], message: "points past the options" });
    }
    for (const [lang, translation] of Object.entries(draft.translations)) {
      if (!translation) continue;
      if (translation.options.length !== count) {
        ctx.addIssue({
          code: "custom",
          path: ["translations", lang, "options"],
          message: `has ${translation.options.length} options, English has ${count}`,
        });
      }
      if (translation.optionRationales && translation.optionRationales.length !== count) {
        ctx.addIssue({
          code: "custom",
          path: ["translations", lang, "optionRationales"],
          message: "must have one entry per option",
        });
      }
      const unique = new Set(translation.options.map((option) => option.trim().toLowerCase()));
      if (unique.size !== translation.options.length) {
        ctx.addIssue({
          code: "custom",
          path: ["translations", lang, "options"],
          message: "has duplicate options",
        });
      }
    }
  });

export type QuestionDraftPayload = z.infer<typeof questionDraftPayloadSchema>;

/** JSON Schema for the Python engine (structural rules; cross-field rules are re-checked here). */
export function questionDraftJsonSchema() {
  return z.toJSONSchema(questionDraftPayloadSchema, { target: "draft-2020-12", io: "input" });
}
