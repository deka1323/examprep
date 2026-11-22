import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";
const ids = {} as Record<
  "paper" | "maths" | "gk" | "percentage" | "history" | "successive",
  string
>;
let counter = 0;

async function question(topicId: string, difficulty: "EASY" | "MEDIUM" | "HARD") {
  counter += 1;
  return runtime.db.question.create({
    data: {
      origin: "GENERATED",
      status: "PUBLISHED",
      difficulty,
      correctOption: 0,
      contentHash: `hash-${counter}`,
      publishedAt: new Date(),
      translations: {
        create: [{ language: "EN", stem: `Question ${counter}?`, options: ["a", "b", "c", "d"] }],
      },
      topics: { create: [{ topicId, isPrimary: true }] },
    },
  });
}

async function publishedSyllabus() {
  const created = await jsonRequest(
    runtime,
    "POST",
    `/admin/v1/papers/${ids.paper}/syllabi`,
    {},
    cookie,
  );
  const syllabus = (await created.json()) as { id: string };
  await jsonRequest(
    runtime,
    "PATCH",
    `/admin/v1/syllabi/${syllabus.id}`,
    { totalQuestions: 6, durationMinutes: 30, negativeMarkPerWrong: 0.25 },
    cookie,
  );
  await jsonRequest(
    runtime,
    "PUT",
    `/admin/v1/syllabi/${syllabus.id}/structure`,
    {
      subjects: [
        {
          subjectId: ids.maths,
          questionCount: 4,
          marks: 4,
          topics: [{ topicId: ids.percentage, weight: 2, maxDifficulty: "MEDIUM" }],
        },
        { subjectId: ids.gk, questionCount: 2, marks: 2, topics: [{ topicId: ids.history }] },
      ],
    },
    cookie,
  );
  const published = await jsonRequest(
    runtime,
    "POST",
    `/admin/v1/syllabi/${syllabus.id}/publish`,
    {},
    cookie,
  );
  expect(published.status).toBe(200);
  return syllabus.id;
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, syllabi, questions, tests, test_blueprints, test_series, generation_targets, pyq_imports, question_drafts, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  const body = await runtime.db.recruitmentBody.create({ data: { code: "SLRC", nameEn: "SLRC" } });
  const exam = await runtime.db.exam.create({
    data: {
      code: "ADRE_G3",
      slug: "adre-g3",
      nameEn: "ADRE Grade III",
      category: "GENERAL_ADMINISTRATION",
      bodyId: body.id,
      papers: { create: [{ code: "HS", nameEn: "HS level" }] },
    },
    include: { papers: true },
  });
  ids.paper = exam.papers[0]!.id;
  const maths = await runtime.db.subject.create({ data: { code: "MATHS", nameEn: "Mathematics" } });
  const gk = await runtime.db.subject.create({ data: { code: "GK", nameEn: "General Knowledge" } });
  ids.maths = maths.id;
  ids.gk = gk.id;
  ids.percentage = (
    await runtime.db.topic.create({
      data: {
        subjectId: maths.id,
        slug: "percentage",
        nameEn: "Percentage",
        path: "maths/percentage",
        depth: 1,
      },
    })
  ).id;
  ids.successive = (
    await runtime.db.topic.create({
      data: {
        subjectId: maths.id,
        parentId: ids.percentage,
        slug: "successive",
        nameEn: "Successive change",
        path: "maths/percentage/successive",
        depth: 2,
      },
    })
  ).id;
  ids.history = (
    await runtime.db.topic.create({
      data: {
        subjectId: gk.id,
        slug: "assam-history",
        nameEn: "History of Assam",
        path: "gk/assam-history",
        depth: 1,
      },
    })
  ).id;
});

beforeEach(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE syllabi, questions, tests, test_blueprints, test_series, generation_targets, pyq_imports, question_drafts RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("syllabi", () => {
  it("validates before publishing, versions, and never edits a published syllabus", async () => {
    const v1 = (await (
      await jsonRequest(runtime, "POST", `/admin/v1/papers/${ids.paper}/syllabi`, {}, cookie)
    ).json()) as { id: string; version: number };
    expect(v1.version).toBe(1);

    const wrongSubject = await jsonRequest(
      runtime,
      "PUT",
      `/admin/v1/syllabi/${v1.id}/structure`,
      { subjects: [{ subjectId: ids.maths, topics: [{ topicId: ids.history }] }] },
      cookie,
    );
    expect(wrongSubject.status).toBe(400);

    await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/syllabi/${v1.id}`,
      { totalQuestions: 10 },
      cookie,
    );
    await jsonRequest(
      runtime,
      "PUT",
      `/admin/v1/syllabi/${v1.id}/structure`,
      {
        subjects: [
          { subjectId: ids.maths, questionCount: 4, topics: [{ topicId: ids.percentage }] },
        ],
      },
      cookie,
    );
    const blocked = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${v1.id}/publish`,
      {},
      cookie,
    );
    expect(blocked.status).toBe(422);
    expect(((await blocked.json()) as { details: string[] }).details[0]).toContain("add up to 4");

    await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/syllabi/${v1.id}`,
      { totalQuestions: 4 },
      cookie,
    );
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/syllabi/${v1.id}/publish`, {}, cookie)).status,
    ).toBe(200);
    expect(
      (
        await jsonRequest(
          runtime,
          "PATCH",
          `/admin/v1/syllabi/${v1.id}`,
          { totalQuestions: 5 },
          cookie,
        )
      ).status,
    ).toBe(409);

    const v2 = (await (
      await jsonRequest(
        runtime,
        "POST",
        `/admin/v1/papers/${ids.paper}/syllabi`,
        { copyFromId: v1.id },
        cookie,
      )
    ).json()) as { id: string; version: number };
    expect(v2.version).toBe(2);
    const copied = (await (
      await jsonRequest(runtime, "GET", `/admin/v1/syllabi/${v2.id}`, undefined, cookie)
    ).json()) as { subjects: Array<{ topics: unknown[] }>; totalQuestions: number };
    expect(copied.totalQuestions).toBe(4);
    expect(copied.subjects[0]!.topics).toHaveLength(1);
    await jsonRequest(runtime, "POST", `/admin/v1/syllabi/${v2.id}/publish`, {}, cookie);
    const statuses = await runtime.db.syllabus.findMany({
      orderBy: { version: "asc" },
      select: { status: true },
    });
    expect(statuses.map((s) => s.status)).toEqual(["ARCHIVED", "PUBLISHED"]);
  });

  it("creates generation targets for every topic, within each topic's difficulty ceiling", async () => {
    const syllabusId = await publishedSyllabus();
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${syllabusId}/targets`,
      { counts: { EASY: 100, MEDIUM: 50, HARD: 20 } },
      cookie,
    );
    expect(await res.json()).toEqual({ saved: 5 }); // percentage stops at MEDIUM
    const hard = await runtime.db.generationTarget.findMany({
      where: { difficulty: "HARD" },
      include: { topic: true },
    });
    expect(hard.map((t) => t.topic.path)).toEqual(["gk/assam-history"]);
  });
});

describe("mock tests", () => {
  async function blueprint(avoidRecentDays = 90) {
    const suggestion = (await (
      await jsonRequest(
        runtime,
        "GET",
        `/admin/v1/papers/${ids.paper}/blueprint-suggestion`,
        undefined,
        cookie,
      )
    ).json()) as { sections: Array<{ negativeMark: number; questionCount: number }> };
    expect(suggestion.sections.map((s) => s.questionCount)).toEqual([4, 2]);
    expect(suggestion.sections[0]!.negativeMark).toBe(0.25);
    const config = {
      ...suggestion,
      difficultyMix: { EASY: 50, MEDIUM: 50, HARD: 0 },
      avoidRecentDays,
    };
    const res = await jsonRequest(
      runtime,
      "POST",
      "/admin/v1/blueprints",
      { examPaperId: ids.paper, name: "Full mock", config },
      cookie,
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  }

  it("reports exactly what is missing when the bank is short", async () => {
    await publishedSyllabus();
    const id = await blueprint();
    await question(ids.percentage, "EASY");
    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/blueprints/${id}/assemble`,
      { titleEn: "Mock 1" },
      cookie,
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: string;
      details: Array<{ section: string; difficulty: string; needed: number; available: number }>;
    };
    expect(body.error).toBe("SHORTFALL");
    expect(body.details).toContainEqual({
      section: "Mathematics",
      difficulty: "EASY",
      needed: 2,
      available: 1,
    });
  });

  it("assembles to the blueprint: difficulty split, ceilings, subtopics, same seed same test", async () => {
    await publishedSyllabus();
    const id = await blueprint(0);
    const hardMaths = await question(ids.percentage, "HARD"); // above the MEDIUM ceiling: never used
    for (const d of ["EASY", "EASY", "MEDIUM", "MEDIUM"] as const)
      await question(ids.percentage, d);
    await question(ids.successive, "EASY"); // subtopic: eligible
    for (const d of ["EASY", "MEDIUM", "MEDIUM"] as const) await question(ids.history, d);

    const first = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/blueprints/${id}/assemble`,
      { titleEn: "Mock 1", seed: "fixed" },
      cookie,
    );
    expect(first.status).toBe(201);
    const testId = ((await first.json()) as { id: string }).id;
    const test = (await (
      await jsonRequest(runtime, "GET", `/admin/v1/tests/${testId}`, undefined, cookie)
    ).json()) as {
      totalMarks: number;
      sections: Array<{ id: string; questionCount: number }>;
      questions: Array<{ sectionId: string; difficulty: string; questionId: string }>;
    };
    expect(test.totalMarks).toBe(6);
    expect(test.questions).toHaveLength(6);
    const maths = test.questions.filter((q) => q.sectionId === test.sections[0]!.id);
    expect(maths.map((q) => q.difficulty).sort()).toEqual(["EASY", "EASY", "MEDIUM", "MEDIUM"]);
    expect(test.questions.map((q) => q.questionId)).not.toContain(hardMaths.id);

    const second = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/blueprints/${id}/assemble`,
      { titleEn: "Mock 2", seed: "fixed" },
      cookie,
    );
    const again = (await (
      await jsonRequest(
        runtime,
        "GET",
        `/admin/v1/tests/${((await second.json()) as { id: string }).id}`,
        undefined,
        cookie,
      )
    ).json()) as { questions: Array<{ questionId: string }> };
    expect(again.questions.map((q) => q.questionId)).toEqual(
      test.questions.map((q) => q.questionId),
    );
  });

  it("swaps a question, validates the schedule, and protects scheduled tests", async () => {
    await publishedSyllabus();
    const id = await blueprint(0);
    for (const d of ["EASY", "EASY", "EASY", "MEDIUM", "MEDIUM"] as const)
      await question(ids.percentage, d);
    for (const d of ["EASY", "MEDIUM"] as const) await question(ids.history, d);
    const testId = (
      (await (
        await jsonRequest(
          runtime,
          "POST",
          `/admin/v1/blueprints/${id}/assemble`,
          { titleEn: "Mock" },
          cookie,
        )
      ).json()) as { id: string }
    ).id;

    const before = await runtime.db.testQuestion.findFirstOrThrow({
      where: { testId, position: 0 },
      include: { question: true },
    });
    const swap = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/tests/${testId}/swap`,
      { position: 0 },
      cookie,
    );
    expect(swap.status).toBe(200);
    const after = await runtime.db.testQuestion.findFirstOrThrow({
      where: { testId, position: 0 },
      include: { question: true },
    });
    expect(after.questionId).not.toBe(before.questionId);
    expect(after.question.difficulty).toBe(before.question.difficulty);

    expect(
      (
        await jsonRequest(
          runtime,
          "PATCH",
          `/admin/v1/tests/${testId}`,
          { status: "SCHEDULED" },
          cookie,
        )
      ).status,
    ).toBe(422);
    const opens = new Date(Date.now() + 86_400_000);
    const closes = new Date(opens.getTime() + 2 * 3_600_000);
    const scheduled = await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/tests/${testId}`,
      { status: "SCHEDULED", opensAt: opens.toISOString(), closesAt: closes.toISOString() },
      cookie,
    );
    expect(scheduled.status).toBe(200);
    expect(
      (await jsonRequest(runtime, "DELETE", `/admin/v1/tests/${testId}`, undefined, cookie)).status,
    ).toBe(409);
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          `/admin/v1/tests/${testId}/swap`,
          { position: 1 },
          cookie,
        )
      ).status,
    ).toBe(409);
  });
});

describe("previous-year papers", () => {
  it("queues an import once, and approved PYQ drafts keep their origin and year", async () => {
    const body = {
      examPaperId: ids.paper,
      year: 2023,
      paperUrl: "https://example.test/adre-2023.pdf",
    };
    expect((await jsonRequest(runtime, "POST", "/admin/v1/pyq-imports", body, cookie)).status).toBe(
      201,
    );
    expect((await jsonRequest(runtime, "POST", "/admin/v1/pyq-imports", body, cookie)).status).toBe(
      409,
    );
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          "/admin/v1/pyq-imports",
          { ...body, year: 2023, paperUrl: "file:///etc/passwd" },
          cookie,
        )
      ).status,
    ).toBe(400);

    const payload = {
      format: "SINGLE_CHOICE",
      difficulty: "MEDIUM",
      topicPaths: ["gk/assam-history"],
      correctOption: 2,
      origin: "PYQ_OFFICIAL",
      pyq: { examPaperId: ids.paper, year: 2023 },
      translations: {
        en: {
          stem: "In which year was the Battle of Saraighat fought?",
          options: ["1661", "1667", "1671", "1682"],
        },
      },
    };
    const draft = await runtime.db.questionDraft.create({
      data: { status: "NEEDS_REVIEW", payload, confidence: 0.9 },
    });
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/drafts/${draft.id}/approve`, {}, cookie))
        .status,
    ).toBe(201);
    const q = await runtime.db.question.findFirstOrThrow({ where: { origin: "PYQ_OFFICIAL" } });
    expect(q).toMatchObject({ pyqYear: 2023, pyqExamPaperId: ids.paper });

    const missingYear = await runtime.db.questionDraft.create({
      data: {
        status: "NEEDS_REVIEW",
        payload: {
          ...payload,
          pyq: undefined,
          translations: { en: { ...payload.translations.en, stem: "Another?" } },
        },
        confidence: 0.9,
      },
    });
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/drafts/${missingYear.id}/approve`, {}, cookie))
        .status,
    ).toBe(422);
  });
});
