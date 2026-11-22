import { z } from "zod";

/**
 * A recruitment cycle and its dates, as the content engine read them from an official notice
 * (change_proposals.proposed where entity = "exam_cycles"). The reviewer can correct any field
 * before approving; approval creates or updates the cycle and its events.
 */

export const examEventTypes = [
  "NOTIFICATION",
  "APPLICATION_START",
  "APPLICATION_END",
  "FEE_PAYMENT_END",
  "CORRECTION_WINDOW",
  "ADMIT_CARD",
  "PHYSICAL_TEST",
  "EXAM",
  "ANSWER_KEY",
  "RESULT",
  "DOCUMENT_VERIFICATION",
  "OTHER",
] as const;

const isoDate = z.iso.datetime({ offset: true });

export const proposedEventSchema = z
  .object({
    type: z.enum(examEventTypes),
    /** Paper code when the date is for one paper only (e.g. "HSLC"). */
    paperCode: z.string().min(1).max(40).nullable().default(null),
    titleEn: z.string().trim().min(1).max(200).nullable().default(null),
    startsAt: isoDate,
    endsAt: isoDate.nullable().default(null),
    isTentative: z.boolean(),
    linkUrl: z.url().nullable().default(null),
  })
  .strict();

export const examCycleProposalSchema = z
  .object({
    examCode: z.string().regex(/^[A-Z0-9_]+$/),
    label: z.string().trim().min(2).max(80),
    year: z.number().int().min(2020).max(2100),
    status: z.enum([
      "ANTICIPATED",
      "NOTIFIED",
      "APPLICATION_OPEN",
      "APPLICATION_CLOSED",
      "ADMIT_CARD_OUT",
      "EXAM_DONE",
      "RESULT_OUT",
      "COMPLETED",
      "CANCELLED",
    ]),
    vacancies: z.number().int().min(0).max(1_000_000).nullable().default(null),
    officialUrl: z.url().nullable().default(null),
    notificationUrl: z.url().nullable().default(null),
    events: z.array(proposedEventSchema).max(30),
  })
  .strict();

export type ExamCycleProposal = z.infer<typeof examCycleProposalSchema>;
export type ProposedEvent = z.infer<typeof proposedEventSchema>;

export function examCycleProposalJsonSchema() {
  return z.toJSONSchema(examCycleProposalSchema, { target: "draft-2020-12", io: "input" });
}
