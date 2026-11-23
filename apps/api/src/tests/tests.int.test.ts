import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import { createLogger } from "../logger.ts";
import { tickTests } from "../worker/tests-tick.ts";

const { runtime, sentCodes } = createTestRuntime();
const ids: Record<"paper" | "free" | "paid" | "sectionA" | "sectionB", string> = {} as never;
const logger = createLogger({ LOG_LEVEL: "fatal", NODE_ENV: "test", SERVICE_INSTANCE: "test" });

async function app(method: string, path: string, body?: unknown, token?: string) {
  return runtime.app.request(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json<T>(method: string, path: string, body: unknown, token: string, status = 200) {
  const res = await app(method, path, body, token);
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

/** A signed-in student (anonymous, then phone verified). */
async function student(phone: string, districtId?: string) {
  const anon = (await app("POST", "/api/auth/sign-in/anonymous", {})).headers.get(
    "set-auth-token",
  )!;
  await json("POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone }, anon);
  const res = await app(
    "POST",
    "/api/auth/phone-number/verify",
    { phoneNumber: phone, code: sentCodes.get(phone) },
    anon,
  );
  const token = res.headers.get("set-auth-token")!;
  if (districtId) await json("PUT", "/v1/me/profile", { locationId: districtId }, token);
  return token;
}

const minutes = (n: number) => new Date(Date.now() + n * 60_000);

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, questions, tests, locations, outbox_events RESTART IDENTITY CASCADE",
  );
  const db = runtime.db;
  const body = await db.recruitmentBody.create({ data: { code: "SLPRB", nameEn: "SLPRB" } });
  const exam = await db.exam.create({
    data: {
      code: "PC",
      slug: "pc",
      nameEn: "Police Constable",
      category: "POLICE",
      bodyId: body.id,
      isActive: true,
    },
  });
  const paper = await db.examPaper.create({
    data: { examId: exam.id, code: "UB", nameEn: "UB", isActive: true },
  });
  const subject = await db.subject.create({ data: { code: "MATHS", nameEn: "Maths" } });
  const topic = await db.topic.create({
    data: { subjectId: subject.id, slug: "pct", nameEn: "Percentage", path: "maths/pct", depth: 1 },
  });
  const questions = [];
  for (let i = 0; i < 6; i++) {
    questions.push(
      await db.question.create({
        data: {
          origin: "GENERATED",
          status: "PUBLISHED",
          difficulty: "MEDIUM",
          correctOption: 0,
          contentHash: `t-${i}`,
          translations: {
            create: [
              {
                language: "EN",
                stem: `Q${i}`,
                options: ["right", "w1", "w2", "w3"],
                explanation: "Because.",
              },
            ],
          },
          topics: { create: { topicId: topic.id } },
        },
      }),
    );
  }
  const makeTest = async (isFree: boolean, title: string) =>
    db.test.create({
      data: {
        examPaperId: paper.id,
        kind: "FULL_MOCK",
        status: "SCHEDULED",
        titleEn: title,
        durationMinutes: 30,
        totalMarks: 12,
        isFree,
        opensAt: minutes(-60),
        closesAt: minutes(60),
        resultsAt: minutes(61),
        sections: {
          create: [
            { titleEn: "A", position: 0, questionCount: 3, marksPerQuestion: 2, negativeMark: 0.5 },
            { titleEn: "B", position: 1, questionCount: 3, marksPerQuestion: 2, negativeMark: 0.5 },
          ],
        },
      },
      include: { sections: { orderBy: { position: "asc" } } },
    });
  const free = await makeTest(true, "Free mock");
  const paid = await makeTest(false, "Paid mock");
  for (const test of [free, paid]) {
    await db.testQuestion.createMany({
      data: questions.map((q, position) => ({
        testId: test.id,
        position,
        sectionId: test.sections[position < 3 ? 0 : 1]!.id,
        questionId: q.id,
      })),
    });
  }
  const district = await db.location.create({
    data: { level: "DISTRICT", lgdCode: 1, nameEn: "Kamrup", path: "18/1" },
  });
  Object.assign(ids, {
    paper: paper.id,
    free: free.id,
    paid: paid.id,
    sectionA: free.sections[0]!.id,
    district: district.id,
  });
  (ids as Record<string, string>).questions = questions.map((q) => q.id).join(",");
});

afterAll(async () => {
  await runtime.close();
});

type Started = {
  attemptId: string;
  deadline: string;
  questions: Array<{
    id: string;
    correctOption: number | null;
    translations: { en: { explanation: string | null } };
  }>;
  saved: Array<{ questionId: string; selectedOption: number | null }>;
};
type Result = {
  status: string;
  score: number;
  correct: number;
  wrong: number;
  test: { phase: string };
  sections: Array<{ titleEn: string; score: number }>;
  rank: { rank: number; of: number; percentile: number; districtRank: number | null } | null;
  solutions: Array<{ id: string; correctOption: number; selectedOption: number | null }> | null;
};

describe("mock tests", () => {
  let first = "";
  let second = "";
  let firstAttempt = "";
  let secondAttempt = "";

  it("needs a signed-in student, and a plan for paid tests", async () => {
    const anon = (await app("POST", "/api/auth/sign-in/anonymous", {})).headers.get(
      "set-auth-token",
    )!;
    const res = await app(
      "POST",
      `/v1/tests/${ids.free}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      anon,
    );
    expect(res.status).toBe(403);

    first = await student("+919800000001", (ids as Record<string, string>).district);
    second = await student("+919800000002");
    const list = await json<Array<{ id: string; phase: string; locked: boolean }>>(
      "GET",
      `/v1/papers/${ids.paper}/tests`,
      undefined,
      first,
    );
    expect(list.find((t) => t.id === ids.free)).toMatchObject({ phase: "live", locked: false });
    expect(list.find((t) => t.id === ids.paid)).toMatchObject({ locked: true });
    const paid = await app(
      "POST",
      `/v1/tests/${ids.paid}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      first,
    );
    expect(paid.status).toBe(402);
  });

  it("serves questions without answers, resumes with the checkpoint, scores negative marking", async () => {
    const started = await json<Started>(
      "POST",
      `/v1/tests/${ids.free}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      first,
    );
    firstAttempt = started.attemptId;
    expect(started.questions).toHaveLength(6);
    expect(
      started.questions.every(
        (q) => q.correctOption === null && q.translations.en.explanation === null,
      ),
    ).toBe(true);

    const qs = started.questions.map((q) => q.id);
    // 4 right, 1 wrong, 1 skipped: 4×2 − 0.5 = 7.5
    const answers = [0, 0, 0, 0, 1, null].map((selectedOption, i) => ({
      questionId: qs[i]!,
      selectedOption,
    }));
    await json(
      "PUT",
      `/v1/test-attempts/${firstAttempt}/checkpoint`,
      { answers: answers.slice(0, 2) },
      first,
    );
    const resumed = await json<Started>(
      "POST",
      `/v1/tests/${ids.free}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      first,
    );
    expect(resumed.attemptId).toBe(firstAttempt);
    expect(resumed.saved).toHaveLength(2);

    const result = await json<Result>(
      "POST",
      `/v1/test-attempts/${firstAttempt}/submit`,
      { answers },
      first,
    );
    expect(result).toMatchObject({
      status: "SUBMITTED",
      score: 7.5,
      correct: 4,
      wrong: 1,
      rank: null,
      solutions: null,
    });
    expect(result.sections.map((s) => s.score)).toEqual([6, 1.5]);

    const again = await app(
      "POST",
      `/v1/tests/${ids.free}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      first,
    );
    expect(again.status).toBe(409);
  });

  it("ends an abandoned attempt with its last checkpoint when time runs out", async () => {
    const started = await json<Started>(
      "POST",
      `/v1/tests/${ids.free}/start`,
      { clientAttemptId: crypto.randomUUID(), language: "EN" },
      second,
    );
    secondAttempt = started.attemptId;
    const qs = started.questions.map((q) => q.id);
    await json(
      "PUT",
      `/v1/test-attempts/${secondAttempt}/checkpoint`,
      { answers: [{ questionId: qs[0], selectedOption: 0 }] },
      second,
    );
    // 30 minutes + grace later, the worker expires it.
    await tickTests({ db: runtime.db, redis: runtime.redis, logger }, minutes(33));
    const result = await json<Result>(
      "GET",
      `/v1/test-attempts/${secondAttempt}`,
      undefined,
      second,
    );
    expect(result).toMatchObject({ status: "EXPIRED", score: 2, correct: 1 });
  });

  it("shows solutions when the window closes and ranks once results are out", async () => {
    await runtime.db.test.update({
      where: { id: ids.free },
      data: { closesAt: minutes(-5), resultsAt: minutes(30) },
    });
    let tick = await tickTests({ db: runtime.db, redis: runtime.redis, logger });
    expect(tick.closed).toBeGreaterThanOrEqual(1);
    const closed = await json<Result>("GET", `/v1/test-attempts/${firstAttempt}`, undefined, first);
    expect(closed.test.phase).toBe("closed");
    expect(closed.rank).toBeNull();
    expect(closed.solutions).toHaveLength(6);
    expect(closed.solutions![4]).toMatchObject({ correctOption: 0, selectedOption: 1 });

    await runtime.db.test.update({ where: { id: ids.free }, data: { resultsAt: minutes(-1) } });
    tick = await tickTests({ db: runtime.db, redis: runtime.redis, logger });
    expect(tick.published).toBe(1);
    const top = await json<Result>("GET", `/v1/test-attempts/${firstAttempt}`, undefined, first);
    expect(top.rank).toEqual({ rank: 1, of: 2, percentile: 50, districtRank: 1 });
    const other = await json<Result>(
      "GET",
      `/v1/test-attempts/${secondAttempt}`,
      undefined,
      second,
    );
    expect(other.rank).toMatchObject({ rank: 2, of: 2, percentile: 0, districtRank: null });
    expect(await runtime.db.outboxEvent.count({ where: { type: "test.results_published" } })).toBe(
      1,
    );

    // A second tick changes nothing.
    expect(await tickTests({ db: runtime.db, redis: runtime.redis, logger })).toMatchObject({
      published: 0,
      closed: 0,
    });
  });
});
