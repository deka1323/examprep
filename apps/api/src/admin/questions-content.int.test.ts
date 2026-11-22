import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";

const payload = (stem = "What is 25% of 200?", options = ["25", "50", "75", "100"]) => ({
  format: "SINGLE_CHOICE",
  difficulty: "EASY",
  topicPaths: ["maths/percentage"],
  correctOption: 1,
  translations: {
    en: { stem, options, explanation: "200 × 25 ÷ 100 = 50" },
    as: { stem: "২০০ৰ ২৫% কিমান?", options: ["২৫", "৫০", "৭৫", "১০০"] },
  },
});

async function publish(p = payload()) {
  const draft = await runtime.db.questionDraft.create({
    data: { status: "NEEDS_REVIEW", payload: p as object, confidence: 1 },
  });
  const res = await jsonRequest(
    runtime,
    "POST",
    `/admin/v1/drafts/${draft.id}/approve`,
    {},
    cookie,
  );
  return ((await res.json()) as { questionId: string }).questionId;
}

async function suspendWithReports(questionId: string, reports: number) {
  await runtime.db.question.update({
    where: { id: questionId },
    data: { status: "SUSPENDED", suspendedReason: `${reports} open reports from students` },
  });
  for (let i = 0; i < reports; i++) {
    const user = await runtime.db.user.create({
      data: { name: "s", email: `s${i}-${questionId}@t.test` },
    });
    await runtime.db.questionReport.create({
      data: { questionId, userId: user.id, language: "AS", reason: "WRONG_ANSWER" },
    });
  }
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, subjects, topics, questions, question_drafts, content_items, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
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
    "TRUNCATE questions, question_drafts, question_reports, question_revisions, content_items, outbox_events RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("flagged questions", () => {
  it("fixing a question keeps the old version, republishes it and accepts the reports", async () => {
    const id = await publish();
    await suspendWithReports(id, 3);

    const list = await jsonRequest(
      runtime,
      "GET",
      "/admin/v1/questions?status=SUSPENDED",
      undefined,
      cookie,
    );
    const body = (await list.json()) as {
      counts: Record<string, number>;
      items: Array<{ id: string; reports: unknown[]; payload: { correctOption: number } }>;
    };
    expect(body.counts.SUSPENDED).toBe(1);
    expect(body.items[0]!.reports).toHaveLength(3);
    expect(body.items[0]!.payload.correctOption).toBe(1);

    const fixed = payload("What is 25 per cent of 200?");
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/questions/${id}/republish`,
      { payload: fixed, note: "clearer wording" },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ version: 2 });

    const question = await runtime.db.question.findUniqueOrThrow({
      where: { id },
      include: { translations: true, revisions: true },
    });
    expect(question.status).toBe("PUBLISHED");
    expect(question.suspendedReason).toBeNull();
    expect(question.translations.find((t) => t.language === "EN")!.stem).toBe(
      "What is 25 per cent of 200?",
    );
    expect(question.revisions).toHaveLength(1);
    expect(
      (question.revisions[0]!.snapshot as { translations: { en: { stem: string } } }).translations
        .en.stem,
    ).toBe("What is 25% of 200?");
    expect(
      await runtime.db.questionReport.count({ where: { questionId: id, status: "ACCEPTED" } }),
    ).toBe(3);
    expect(await runtime.db.outboxEvent.count({ where: { type: "question.corrected" } })).toBe(1);
  });

  it("republishing unchanged rejects the reports as checked", async () => {
    const id = await publish();
    await suspendWithReports(id, 2);
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/questions/${id}/republish`, {}, cookie))
        .status,
    ).toBe(200);
    expect(
      await runtime.db.questionReport.count({ where: { questionId: id, status: "REJECTED" } }),
    ).toBe(2);
    expect((await runtime.db.question.findUniqueOrThrow({ where: { id } })).version).toBe(1);
  });

  it("a correction may not turn a question into a copy of another", async () => {
    const first = await publish();
    const second = await publish(payload("What is 10% of 300?", ["30", "3", "300", "33"]));
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/questions/${second}/republish`,
      { payload: payload() },
      cookie,
    );
    expect(res.status).toBe(409);
    expect(first).not.toBe(second);
  });

  it("retiring takes it out for good", async () => {
    const id = await publish();
    await suspendWithReports(id, 1);
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          `/admin/v1/questions/${id}/retire`,
          { reason: "syllabus changed" },
          cookie,
        )
      ).status,
    ).toBe(200);
    expect((await runtime.db.question.findUniqueOrThrow({ where: { id } })).status).toBe("RETIRED");
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/questions/${id}/republish`, {}, cookie))
        .status,
    ).toBe(409);
  });

  it("finds published questions by Q# number or text", async () => {
    await publish();
    const byText = await jsonRequest(
      runtime,
      "GET",
      "/admin/v1/questions?status=PUBLISHED&q=25%25%20of",
      undefined,
      cookie,
    );
    expect(((await byText.json()) as { items: unknown[] }).items).toHaveLength(1);
    const question = await runtime.db.question.findFirstOrThrow();
    const byNumber = await jsonRequest(
      runtime,
      "GET",
      `/admin/v1/questions?status=PUBLISHED&q=%23${question.number}`,
      undefined,
      cookie,
    );
    expect(((await byNumber.json()) as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe("tips and reminders", () => {
  it("approving a draft publishes it; reminders must fit a push notification", async () => {
    const draft = await runtime.db.contentItem.create({
      data: { kind: "REMINDER", language: "AS", body: "আজি দহটা প্ৰশ্ন।", tags: ["morning"] },
    });
    const list = await jsonRequest(runtime, "GET", "/admin/v1/content-items", undefined, cookie);
    expect(((await list.json()) as { items: unknown[] }).items).toHaveLength(1);

    const tooLong = await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/content-items/${draft.id}`,
      { body: "x".repeat(121) },
      cookie,
    );
    expect(tooLong.status).toBe(400);

    const approved = await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/content-items/${draft.id}`,
      { status: "PUBLISHED" },
      cookie,
    );
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as { approvedAt: string | null }).approvedAt).not.toBeNull();

    const manual = await jsonRequest(
      runtime,
      "POST",
      "/admin/v1/content-items",
      { kind: "TIP", language: "EN", body: "Read the notification's syllabus section twice." },
      cookie,
    );
    expect(manual.status).toBe(201);
    expect(((await manual.json()) as { status: string }).status).toBe("PUBLISHED");
  });
});
