import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime, sentCodes } = createTestRuntime();
const password = "a-long-test-password";
let staffCookie = "";
let subjectId = "";

const draftPayload = (stem = "What is 25% of 200?") => ({
  format: "SINGLE_CHOICE",
  difficulty: "EASY",
  topicPaths: ["maths/percentage"],
  correctOption: 1,
  translations: {
    en: { stem, options: ["25", "50", "75", "100"], explanation: "200 × 25 ÷ 100 = 50" },
    as: { stem: "২০০ৰ ২৫% কিমান?", options: ["২৫", "৫০", "৭৫", "১০০"] },
  },
});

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
  subjectId = subject.id;
  await runtime.db.topic.create({
    data: {
      subjectId,
      slug: "percentage",
      nameEn: "Percentage",
      path: "maths/percentage",
      depth: 1,
    },
  });
});

beforeEach(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE questions, question_drafts RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("staff guard", () => {
  it("rejects requests without a session", async () => {
    expect((await jsonRequest(runtime, "GET", "/admin/v1/overview")).status).toBe(401);
  });

  it("rejects students", async () => {
    const phone = "+919876500000";
    await jsonRequest(runtime, "POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone });
    const verify = await jsonRequest(runtime, "POST", "/api/auth/phone-number/verify", {
      phoneNumber: phone,
      code: sentCodes.get(phone),
    });
    const studentCookie = (verify.headers.get("set-cookie") ?? "").split(";")[0];
    const res = await jsonRequest(runtime, "GET", "/admin/v1/overview", undefined, studentCookie);
    expect(res.status).toBe(403);
  });

  it("lets staff in", async () => {
    const res = await jsonRequest(runtime, "GET", "/admin/v1/me", undefined, staffCookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ email: "owner@example.test", role: "admin" });
  });
});

describe("topic tree", () => {
  it("creates a child topic with a path under its parent, and refuses duplicates", async () => {
    const parent = await runtime.db.topic.findUniqueOrThrow({
      where: { path: "maths/percentage" },
    });
    const body = {
      subjectId,
      parentId: parent.id,
      slug: "successive-change",
      nameEn: "Successive percentage change",
    };
    const res = await jsonRequest(runtime, "POST", "/admin/v1/topics", body, staffCookie);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      path: "maths/percentage/successive-change",
      depth: 2,
    });
    expect((await jsonRequest(runtime, "POST", "/admin/v1/topics", body, staffCookie)).status).toBe(
      409,
    );
    expect(await runtime.db.auditLog.count({ where: { action: "topic.create" } })).toBe(1);
  });

  it("validates input and lists every problem", async () => {
    const res = await jsonRequest(
      runtime,
      "POST",
      "/admin/v1/topics",
      { subjectId, slug: "Bad Slug" },
      staffCookie,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { issues: Array<{ path: string }> };
    expect(body.issues.map((issue) => issue.path).sort()).toEqual(["nameEn", "slug"]);
  });
});

describe("review queue", () => {
  async function createDraft(payload: unknown, confidence = 0.8) {
    return runtime.db.questionDraft.create({
      data: { status: "NEEDS_REVIEW", payload: payload as object, confidence },
    });
  }

  it("approving a draft publishes the question in both languages, once", async () => {
    const draft = await createDraft(draftPayload());
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${draft.id}/approve`,
      {},
      staffCookie,
    );
    expect(res.status).toBe(201);
    const { questionId } = (await res.json()) as { questionId: string };

    const question = await runtime.db.question.findUniqueOrThrow({
      where: { id: questionId },
      include: { translations: true, topics: true, stats: true },
    });
    expect(question.status).toBe("PUBLISHED");
    expect(question.correctOption).toBe(1);
    expect(question.translations.map((t) => t.language).sort()).toEqual(["AS", "EN"]);
    expect(question.topics).toHaveLength(1);
    expect(question.stats).not.toBeNull();
    expect(
      await runtime.db.outboxEvent.count({
        where: { type: "question.published", aggregateId: questionId },
      }),
    ).toBe(1);

    // The same draft cannot be approved twice.
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/drafts/${draft.id}/approve`, {}, staffCookie))
        .status,
    ).toBe(409);
  });

  it("refuses an exact duplicate of a published question (whitespace and option order ignored)", async () => {
    const first = await createDraft(draftPayload());
    await jsonRequest(runtime, "POST", `/admin/v1/drafts/${first.id}/approve`, {}, staffCookie);
    const copy = draftPayload("  what is 25%   of 200? ");
    copy.translations.en.options = ["100", "75", "50", "25"];
    copy.correctOption = 2;
    const second = await createDraft(copy);
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${second.id}/approve`,
      {},
      staffCookie,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "DUPLICATE" });
  });

  it("approves with the reviewer's edits and validates them against the contract", async () => {
    const draft = await createDraft(draftPayload());
    const broken = { ...draftPayload(), correctOption: 9 };
    const bad = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${draft.id}/approve`,
      { payload: broken },
      staffCookie,
    );
    expect(bad.status).toBe(422);

    const edited = draftPayload("What is 30% of 200?");
    edited.translations.en.options = ["30", "60", "90", "120"];
    const ok = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${draft.id}/approve`,
      { payload: edited },
      staffCookie,
    );
    expect(ok.status).toBe(201);
    const en = await runtime.db.questionTranslation.findFirstOrThrow({ where: { language: "EN" } });
    expect(en.stem).toBe("What is 30% of 200?");
    expect(await runtime.db.auditLog.count({ where: { action: "draft.approve_edited" } })).toBe(1);
  });

  it("rejects a draft with an unknown topic, and rejecting records the reason", async () => {
    const draft = await createDraft({ ...draftPayload(), topicPaths: ["maths/nope"] });
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${draft.id}/approve`,
      {},
      staffCookie,
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: "UNKNOWN_TOPIC", details: ["maths/nope"] });

    const reject = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/drafts/${draft.id}/reject`,
      { reason: "wrong topic" },
      staffCookie,
    );
    expect(reject.status).toBe(200);
    expect(
      await runtime.db.questionDraft.findUniqueOrThrow({ where: { id: draft.id } }),
    ).toMatchObject({
      status: "REJECTED",
      rejectReason: "wrong topic",
    });
  });

  it("lists the queue highest confidence first", async () => {
    await createDraft(draftPayload("Low?"), 0.3);
    await createDraft(draftPayload("High?"), 0.9);
    const res = await jsonRequest(runtime, "GET", "/admin/v1/drafts", undefined, staffCookie);
    const body = (await res.json()) as { total: number; items: Array<{ confidence: number }> };
    expect(body.total).toBe(2);
    expect(body.items.map((item) => item.confidence)).toEqual([0.9, 0.3]);
  });

  it("pages through the queue and picks drafts by id", async () => {
    const low = await createDraft(draftPayload("Low?"), 0.3);
    await createDraft(draftPayload("Mid?"), 0.6);
    const high = await createDraft(draftPayload("High?"), 0.9);
    type Page = { total: number; items: Array<{ id: string; confidence: number }> };
    const page = async (query: string) =>
      (await (
        await jsonRequest(runtime, "GET", `/admin/v1/drafts?${query}`, undefined, staffCookie)
      ).json()) as Page;

    const second = await page("limit=2&offset=2");
    expect(second.total).toBe(3);
    expect(second.items.map((item) => item.confidence)).toEqual([0.3]);

    const picked = await page(`ids=${high.id},${low.id}`);
    expect(picked.total).toBe(2);
    expect(picked.items.map((item) => item.id)).toEqual([high.id, low.id]);

    const bad = await jsonRequest(
      runtime,
      "GET",
      "/admin/v1/drafts?ids=nope",
      undefined,
      staffCookie,
    );
    expect(bad.status).toBe(400);
  });
});

describe("generation targets", () => {
  it("saving the same target twice updates it, and counts published questions per difficulty", async () => {
    const topic = await runtime.db.topic.findUniqueOrThrow({ where: { path: "maths/percentage" } });
    const body = { topicId: topic.id, difficulty: "EASY", targetCount: 100, priority: 60 };
    expect(
      (await jsonRequest(runtime, "PUT", "/admin/v1/generation-targets", body, staffCookie)).status,
    ).toBe(200);
    await jsonRequest(
      runtime,
      "PUT",
      "/admin/v1/generation-targets",
      { ...body, targetCount: 150 },
      staffCookie,
    );
    expect(await runtime.db.generationTarget.count()).toBe(1);

    // One EASY question published; a HARD target for the same topic must not count it.
    const draft = await runtime.db.questionDraft.create({
      data: { status: "NEEDS_REVIEW", payload: draftPayload() as object, confidence: 1 },
    });
    await jsonRequest(runtime, "POST", `/admin/v1/drafts/${draft.id}/approve`, {}, staffCookie);
    await jsonRequest(
      runtime,
      "PUT",
      "/admin/v1/generation-targets",
      { ...body, difficulty: "HARD" },
      staffCookie,
    );

    const res = await jsonRequest(
      runtime,
      "GET",
      "/admin/v1/generation-targets",
      undefined,
      staffCookie,
    );
    const targets = (await res.json()) as Array<{
      difficulty: string;
      targetCount: number;
      published: number;
    }>;
    const byDifficulty = Object.fromEntries(targets.map((t) => [t.difficulty, t]));
    expect(byDifficulty.EASY).toMatchObject({ targetCount: 150, published: 1 });
    expect(byDifficulty.HARD).toMatchObject({ published: 0 });
  });
});
