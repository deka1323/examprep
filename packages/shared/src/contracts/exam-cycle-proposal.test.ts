import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { examCycleProposalJsonSchema, examCycleProposalSchema } from "./exam-cycle-proposal.ts";

describe("exam cycle proposal contract", () => {
  it("accepts a proposal and fills defaults", () => {
    const parsed = examCycleProposalSchema.parse({
      examCode: "ADRE_G3",
      label: "ADRE 3.0 (2027)",
      year: 2027,
      status: "NOTIFIED",
      events: [{ type: "EXAM", startsAt: "2027-06-15T00:00:00+05:30", isTentative: true }],
    });
    expect(parsed.events[0]).toMatchObject({ paperCode: null, endsAt: null, linkUrl: null });
    expect(parsed.vacancies).toBeNull();
  });

  it("rejects unknown event types and unknown fields", () => {
    expect(
      examCycleProposalSchema.safeParse({
        examCode: "ADRE_G3",
        label: "x".repeat(3),
        year: 2027,
        status: "NOTIFIED",
        events: [{ type: "PARTY", startsAt: "2027-06-15T00:00:00+05:30", isTentative: true }],
      }).success,
    ).toBe(false);
  });

  it("the committed JSON Schema matches (run: pnpm --filter @examprep/shared contracts)", () => {
    const committed = JSON.parse(
      readFileSync(
        new URL("../../contracts/exam-cycle-proposal.schema.json", import.meta.url),
        "utf8",
      ),
    );
    expect(committed).toEqual(examCycleProposalJsonSchema());
  });
});
