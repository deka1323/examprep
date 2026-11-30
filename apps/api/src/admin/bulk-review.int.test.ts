import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime, sentCodes } = createTestRuntime();
const password = "a-long-test-password";
let staffCookie = "";

const draftPayload = (stem: string) => ({
  format: "SINGLE_CHOICE",
  difficulty: "EASY",
  topicPaths: ["maths/percentage"],
  correctOption: 1,
  translations: {
    en: { stem, options: ["25", "50", "75", "100"], explanation: "200 × 25 ÷ 100 = 50" },
    as: { stem: "২০০ৰ ২৫% কিমান?", options: ["২৫", "৫০", "৭৫", "১০০"] },
  },
});

type Status = "NEEDS_REVIEW" | "REJECTED_AUTO" | "PENDING_CHECKS" | "APPROVED" | "REJECTED";

async function createDraft(stem: string, status: Status = "NEEDS_REVIEW", payload?: unknown) {
  return runtime.db.questionDraft.create({
    data: { status, payload: (payload ?? draftPayload(stem)) as object, confidence: 0.8 },
  });
}

const bulk = (body: unknown, cookie: string | null = staffCookie) =>
  jsonRequest(runtime, "POST", "/admin/v1/drafts/bulk", body, cookie ?? undefined);

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, subjects, topics, questions, question_drafts, pipeline_runs, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, { email: "owner@example.test", password, name: "Owner" });
  staffCookie = await signIn(runtime, "owner@example.test", password);
  const subject = await runtime.db.subject.create({
    data: { code: "MATHS", nameEn: "Mathematics" },
  });
  await runtime.db.topic.create({
    data: {
      subjectId: subject.id,
      slug: "percentage",
      nameEn: "Percentage",
      path: "maths/percentage",
      depth: 1,
    },
  });
});

beforeEach(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE questions, question_drafts, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("bulk review: permissions and validation", () => {
  it("needs a staff session", async () => {
    const draft = await createDraft("Q1?");
    expect((await bulk({ action: "approve", ids: [draft.id] }, null)).status).toBe(401);

    const phone = "+919876500001";
    await jsonRequest(runtime, "POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone });
    const verify = await jsonRequest(runtime, "POST", "/api/auth/phone-number/verify", {
      phoneNumber: phone,
      code: sentCodes.get(phone),
    });
    const studentCookie = (verify.headers.get("set-cookie") ?? "").split(";")[0];
    expect((await bulk({ action: "approve", ids: [draft.id] }, studentCookie)).status).toBe(403);
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: draft.id } })).status,
    ).toBe("NEEDS_REVIEW");
  });

  it("refuses bodies that are ambiguous, too large or aimed at finished lists", async () => {
    const id = (await createDraft("Q1?")).id;
    const tooMany = Array.from({ length: 501 }, () => crypto.randomUUID());
    for (const body of [
      { action: "approve" },
      { action: "approve", ids: [id], filter: { status: "NEEDS_REVIEW" } },
      { action: "approve", ids: [] },
      { action: "approve", ids: tooMany },
      { action: "approve", filter: { status: "APPROVED" } },
      { action: "approve", ids: [id], reason: "no reason for approve" },
      { action: "reject", ids: [id], reason: "x" },
      { action: "publish", ids: [id] },
    ]) {
      expect((await bulk(body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });
});

describe("bulk approve", () => {
  it("publishes pending drafts with the single approve's side effects and skips the rest", async () => {
    const a = await createDraft("Q1?");
    const b = await createDraft("Q2?", "REJECTED_AUTO");
    const done = await createDraft("Q3?", "APPROVED");
    const gone = await createDraft("Q4?", "REJECTED");
    const broken = await createDraft("Q5?", "NEEDS_REVIEW", {
      ...draftPayload("Q5?"),
      correctOption: 9,
    });
    const offTopic = await createDraft("Q6?", "NEEDS_REVIEW", {
      ...draftPayload("Q6?"),
      topicPaths: ["maths/nope"],
    });
    // Same content twice in one batch: the first is published, the second is a duplicate.
    const twin1 = await createDraft("Twin?");
    const twin2 = await createDraft("  twin? ");
    const missing = crypto.randomUUID();

    const res = await bulk({
      action: "approve",
      ids: [
        a.id,
        b.id,
        done.id,
        gone.id,
        broken.id,
        offTopic.id,
        twin1.id,
        twin2.id,
        missing,
        a.id,
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      matched: number;
      approved: number;
      rejected: number;
      skipped: number;
      skippedBy: Record<string, number>;
      failures: Array<{ id: string; code: string }>;
    };
    expect(body).toMatchObject({
      matched: 9,
      approved: 3,
      rejected: 0,
      skipped: 6,
      skippedBy: {
        NOT_REVIEWABLE: 2,
        INVALID_PAYLOAD: 1,
        UNKNOWN_TOPIC: 1,
        DUPLICATE: 1,
        NOT_FOUND: 1,
      },
    });
    expect(body.failures.map((f) => f.id).sort()).toEqual(
      [broken.id, offTopic.id, twin2.id, missing].sort(),
    );

    const approved = await runtime.db.questionDraft.findMany({
      where: { id: { in: [a.id, b.id, twin1.id] } },
    });
    expect(approved.every((d) => d.status === "APPROVED" && d.questionId && d.reviewedById)).toBe(
      true,
    );
    const questionIds = approved.map((d) => d.questionId!);
    const questions = await runtime.db.question.findMany({
      where: { id: { in: questionIds } },
      include: { translations: true, topics: true, stats: true },
    });
    expect(questions).toHaveLength(3);
    for (const q of questions) {
      expect(q.status).toBe("PUBLISHED");
      expect(q.translations).toHaveLength(2);
      expect(q.topics).toHaveLength(1);
      expect(q.stats).not.toBeNull();
    }
    expect(
      await runtime.db.outboxEvent.count({
        where: { type: "question.published", aggregateId: { in: questionIds } },
      }),
    ).toBe(3);
    expect(await runtime.db.auditLog.count({ where: { action: "draft.approve" } })).toBe(3);
    // Skipped drafts are untouched.
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: gone.id } })).status,
    ).toBe("REJECTED");
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: broken.id } })).status,
    ).toBe("NEEDS_REVIEW");
  });

  it("skips a draft that duplicates an already published question", async () => {
    const first = await createDraft("Same?");
    await bulk({ action: "approve", ids: [first.id] });
    const copy = await createDraft("SAME?");
    const body = (await (await bulk({ action: "approve", ids: [copy.id] })).json()) as {
      approved: number;
      skippedBy: Record<string, number>;
    };
    expect(body).toMatchObject({ approved: 0, skippedBy: { DUPLICATE: 1 } });
  });

  it("approves every draft in a list, paging past the batch size, and only that list", async () => {
    await runtime.db.questionDraft.createMany({
      data: Array.from({ length: 520 }, (_, i) => ({
        status: "NEEDS_REVIEW" as const,
        payload: draftPayload(`Paged ${i}?`) as object,
        confidence: 0.8,
      })),
    });
    const other = await createDraft("Auto-rejected?", "REJECTED_AUTO");

    const res = await bulk({ action: "approve", filter: { status: "NEEDS_REVIEW" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ matched: 520, approved: 520, skipped: 0 });
    expect(await runtime.db.question.count()).toBe(520);
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: other.id } })).status,
    ).toBe("REJECTED_AUTO");
  }, 120_000);
});

describe("bulk reject", () => {
  it("rejects pending drafts with a shared reason and skips finished ones", async () => {
    const a = await createDraft("Q1?");
    const b = await createDraft("Q2?", "PENDING_CHECKS");
    const done = await createDraft("Q3?", "APPROVED");

    const res = await bulk({
      action: "reject",
      ids: [a.id, b.id, done.id],
      reason: "off-syllabus",
    });
    expect(await res.json()).toMatchObject({
      matched: 3,
      approved: 0,
      rejected: 2,
      skipped: 1,
      skippedBy: { NOT_REVIEWABLE: 1 },
      failures: [],
    });
    const rows = await runtime.db.questionDraft.findMany({ where: { id: { in: [a.id, b.id] } } });
    for (const row of rows) {
      expect(row).toMatchObject({ status: "REJECTED", rejectReason: "off-syllabus" });
      expect(row.reviewedById).not.toBeNull();
    }
    expect(await runtime.db.auditLog.count({ where: { action: "draft.reject" } })).toBe(2);
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: done.id } })).status,
    ).toBe("APPROVED");
    // Rejection publishes nothing.
    expect(await runtime.db.outboxEvent.count()).toBe(0);
  });

  it("rejects a whole list with the default reason when none is given", async () => {
    await createDraft("A?", "REJECTED_AUTO");
    await createDraft("B?", "REJECTED_AUTO");
    const keep = await createDraft("C?");
    const res = await bulk({ action: "reject", filter: { status: "REJECTED_AUTO" } });
    expect(await res.json()).toMatchObject({ matched: 2, rejected: 2, skipped: 0 });
    expect(
      await runtime.db.questionDraft.count({
        where: { status: "REJECTED", rejectReason: "Rejected in bulk review" },
      }),
    ).toBe(2);
    expect(
      (await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: keep.id } })).status,
    ).toBe("NEEDS_REVIEW");
  });
});
