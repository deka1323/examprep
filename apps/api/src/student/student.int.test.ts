import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

const { runtime, sentCodes } = createTestRuntime();
const ids: Record<string, string> = {};
const qids: string[] = [];

/** A request as the Android app sends it: no Origin, the session as a bearer token. */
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

async function anonymous(): Promise<string> {
  const res = await app("POST", "/api/auth/sign-in/anonymous", {});
  expect(res.status).toBe(200);
  const token = res.headers.get("set-auth-token");
  expect(token).toBeTruthy();
  return token!;
}

async function seed() {
  const db = runtime.db;
  const body = await db.recruitmentBody.create({ data: { code: "SLPRB", nameEn: "SLPRB" } });
  const exam = await db.exam.create({
    data: {
      code: "POLICE_CONSTABLE",
      slug: "police-constable",
      nameEn: "Assam Police Constable",
      category: "POLICE",
      bodyId: body.id,
      isActive: true,
    },
  });
  const paper = await db.examPaper.create({
    data: { examId: exam.id, code: "UB", nameEn: "Constable (UB)", isActive: true },
  });
  const maths = await db.subject.create({ data: { code: "MATHS", nameEn: "Mathematics" } });
  const pct = await db.topic.create({
    data: {
      subjectId: maths.id,
      slug: "percentage",
      nameEn: "Percentage",
      path: "maths/percentage",
      depth: 1,
    },
  });
  const syllabus = await db.syllabus.create({
    data: { examPaperId: paper.id, version: 1, status: "PUBLISHED", totalQuestions: 100 },
  });
  await db.syllabusSubject.create({
    data: {
      syllabusId: syllabus.id,
      subjectId: maths.id,
      questionCount: 100,
      topics: { create: [{ topicId: pct.id }] },
    },
  });
  for (let i = 0; i < 12; i++) {
    const q = await db.question.create({
      data: {
        origin: "GENERATED",
        status: "PUBLISHED",
        difficulty: (["EASY", "MEDIUM", "HARD"] as const)[i % 3]!,
        correctOption: 1,
        contentHash: `hash-${i}`,
        publishedAt: new Date(),
        translations: {
          create: [
            {
              language: "EN",
              stem: `What is ${i}% of 100?`,
              options: ["0", String(i), "2", "3"],
              explanation: "Because.",
            },
            { language: "AS", stem: `১০০ৰ ${i}% কিমান?`, options: ["০", String(i), "২", "৩"] },
          ],
        },
        topics: { create: { topicId: pct.id } },
      },
    });
    qids.push(q.id);
  }
  Object.assign(ids, { exam: exam.id, paper: paper.id, maths: maths.id, pct: pct.id });
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, syllabi, questions, quizzes, content_items, outbox_events, app_config RESTART IDENTITY CASCADE",
  );
  await seed();
});

beforeEach(async () => {
  sentCodes.clear();
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, attempts, attempt_answers, user_question_states, quizzes RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

function answers(
  questions: Array<{ id: string; correctOption: number }>,
  pattern: Array<"right" | "wrong" | "skip" | "guess">,
) {
  const now = new Date().toISOString();
  return questions.map((q, position) => {
    const kind = pattern[position % pattern.length]!;
    return {
      questionId: q.id,
      position,
      selectedOption:
        kind === "skip" ? null : kind === "wrong" ? (q.correctOption + 1) % 4 : q.correctOption,
      guessed: kind === "guess",
      timeMs: 20_000,
      answeredAt: now,
    };
  });
}

function attempt(extra: object, list: ReturnType<typeof answers>) {
  return {
    clientAttemptId: crypto.randomUUID(),
    kind: "PRACTICE",
    examPaperId: ids.paper,
    language: "AS",
    startedAt: new Date().toISOString(),
    durationMs: 120_000,
    answers: list,
    ...extra,
  };
}

describe("sessions", () => {
  it("starts anonymous and refuses requests without a session", async () => {
    expect((await app("GET", "/v1/me")).status).toBe(401);
    const token = await anonymous();
    const me = await json<{ isAnonymous: boolean; profile: unknown }>(
      "GET",
      "/v1/me",
      undefined,
      token,
    );
    expect(me).toMatchObject({ isAnonymous: true, profile: null });
  });

  it("is still behind the minimum-build gate", async () => {
    const token = await anonymous();
    await runtime.db.appRelease.create({
      data: { build: 20, version: "1.2", minSupportedBuild: 15 },
    });
    const res = await runtime.app.request("/v1/me", {
      headers: { Authorization: `Bearer ${token}`, "X-App-Build": "10" },
    });
    expect(res.status).toBe(426);
    await runtime.db.appRelease.deleteMany();
  });
});

describe("onboarding and catalog", () => {
  it("saves language, goal and the target exam", async () => {
    const token = await anonymous();
    const catalog = await json<Array<{ papers: Array<{ id: string; ready: boolean }> }>>(
      "GET",
      "/v1/catalog",
      undefined,
      token,
    );
    expect(catalog[0]!.papers).toEqual([expect.objectContaining({ id: ids.paper, ready: true })]);

    await json(
      "PUT",
      "/v1/me/profile",
      { appLanguage: "AS", dailyGoalQuestions: 20, readingFontScale: 1.2 },
      token,
    );
    await json(
      "PUT",
      "/v1/me/target-exams",
      { papers: [{ examPaperId: ids.paper, isPrimary: true }] },
      token,
    );
    const bad = await app("PUT", "/v1/me/profile", { dailyGoalQuestions: 1 }, token);
    expect(bad.status).toBe(400);

    const me = await json<{
      profile: { dailyGoalQuestions: number; readingFontScale: number };
      targets: unknown[];
    }>("GET", "/v1/me", undefined, token);
    expect(me.profile).toMatchObject({ dailyGoalQuestions: 20, readingFontScale: 1.2 });
    expect(me.targets).toEqual([{ examPaperId: ids.paper, isPrimary: true }]);

    const paper = await json<{
      syllabus: {
        subjects: Array<{ topics: Array<{ questions: number; progress: { state: string } }> }>;
      };
    }>("GET", `/v1/papers/${ids.paper}`, undefined, token);
    expect(paper.syllabus.subjects[0]!.topics[0]).toMatchObject({
      questions: 12,
      progress: { state: "NOT_STARTED" },
    });
  });
});

describe("practice", () => {
  it("never repeats a question until everything in scope has been seen", async () => {
    const token = await anonymous();
    type Set = {
      questions: Array<{
        id: string;
        correctOption: number;
        translations: { as: { stem: string } };
      }>;
      unseen: number;
    };
    const first = await json<Set>(
      "POST",
      "/v1/practice",
      { examPaperId: ids.paper, count: 5 },
      token,
    );
    expect(first.questions).toHaveLength(5);
    expect(first.unseen).toBe(5);
    expect(first.questions[0]!.translations.as.stem).toContain("কিমান");
    await json("POST", "/v1/attempts", attempt({}, answers(first.questions, ["right"])), token);

    const second = await json<Set>(
      "POST",
      "/v1/practice",
      { examPaperId: ids.paper, count: 5 },
      token,
    );
    expect(
      second.questions.map((q) => q.id).some((id) => first.questions.some((q) => q.id === id)),
    ).toBe(false);
    await json("POST", "/v1/attempts", attempt({}, answers(second.questions, ["right"])), token);

    // 10 of 12 seen: 2 new ones first, then the ones seen longest ago.
    const third = await json<Set>(
      "POST",
      "/v1/practice",
      { examPaperId: ids.paper, count: 5 },
      token,
    );
    expect(third.unseen).toBe(2);
    expect(third.questions).toHaveLength(5);
  });

  it("scores an attempt once, however often it is sent, and remembers what it taught", async () => {
    const token = await anonymous();
    const set = await json<{
      questions: Array<{ id: string; correctOption: number; difficulty: string }>;
    }>("POST", "/v1/practice", { examPaperId: ids.paper, count: 8 }, token);
    const body = attempt(
      { daily: true },
      answers(set.questions, ["right", "wrong", "skip", "guess"]),
    );
    const summary = await json<{
      correct: number;
      wrong: number;
      skipped: number;
      streak: number;
      today: { answered: number };
      points: number;
    }>("POST", "/v1/attempts", body, token);
    expect(summary).toMatchObject({
      correct: 4,
      wrong: 2,
      skipped: 2,
      streak: 1,
      today: { answered: 6 },
    });
    expect(summary.points).toBeGreaterThan(0);
    const again = await json<{ attemptId: string }>("POST", "/v1/attempts", body, token);
    expect(await runtime.db.attempt.count()).toBe(1);
    expect(again).toMatchObject({ correct: 4 });

    // Wrong, skipped and guessed questions come back for revision; confident right ones don't.
    const revision = await json<{ due: number; mistakes: number; guesses: number }>(
      "GET",
      "/v1/revision",
      undefined,
      token,
    );
    expect(revision).toMatchObject({ due: 0, mistakes: 2, guesses: 2 });
    const scheduled = await runtime.db.userQuestionState.count({
      where: { srsDueAt: { not: null } },
    });
    expect(scheduled).toBe(6);
    const mistakes = await json<{ questions: unknown[] }>(
      "POST",
      "/v1/revision",
      { source: "mistakes" },
      token,
    );
    expect(mistakes.questions).toHaveLength(2);

    const progress = await runtime.db.userTopicProgress.findFirstOrThrow();
    expect(progress).toMatchObject({ answered: 6, correct: 4, uniqueSeen: 8 });
  });

  it("rejects attempts with unknown or repeated questions", async () => {
    const token = await anonymous();
    const base = answers([{ id: qids[0]!, correctOption: 1 }], ["right"]);
    const twice = await app(
      "POST",
      "/v1/attempts",
      attempt({}, [...base, { ...base[0]!, position: 1 }]),
      token,
    );
    expect(twice.status).toBe(422);
    const unknown = await app(
      "POST",
      "/v1/attempts",
      attempt({}, [{ ...base[0]!, questionId: crypto.randomUUID() }]),
      token,
    );
    expect(unknown.status).toBe(422);
  });

  it("bookmarks, notes and reports", async () => {
    const token = await anonymous();
    const state = await json(
      "PUT",
      `/v1/questions/${qids[0]}/state`,
      { bookmarked: true, note: "tricky" },
      token,
    );
    expect(state).toEqual({ bookmarked: true, note: "tricky", mastered: false });
    const bookmarks = await json<{
      questions: Array<{ id: string; bookmarked: boolean; note: string }>;
    }>("POST", "/v1/revision", { source: "bookmarks" }, token);
    expect(bookmarks.questions).toEqual([
      expect.objectContaining({ id: qids[0], bookmarked: true, note: "tricky" }),
    ]);

    const report = { reason: "WRONG_ANSWER", language: "AS", note: "key looks wrong" };
    const first = await json<{ id: string }>(
      "POST",
      `/v1/questions/${qids[0]}/report`,
      report,
      token,
      201,
    );
    const second = await json<{ id: string }>(
      "POST",
      `/v1/questions/${qids[0]}/report`,
      report,
      token,
    );
    expect(second.id).toBe(first.id);
  });
});

describe("offline packs", () => {
  it("packs unseen questions with the syllabus map, and leaves out what was already done", async () => {
    const token = await anonymous();
    type Pack = {
      questions: Array<{ id: string; correctOption: number; translations: { as: unknown } }>;
      topics: Array<{ subjectId: string; path: string }>;
    };
    const first = await json<Pack>(
      "POST",
      "/v1/packs",
      { examPaperId: ids.paper, size: 20 },
      token,
    );
    expect(first.questions).toHaveLength(12);
    expect(first.topics).toEqual([
      expect.objectContaining({ subjectId: ids.maths, path: "maths/percentage" }),
    ]);
    expect(first.questions[0]!.translations.as).toBeTruthy();

    await json(
      "POST",
      "/v1/attempts",
      attempt({ source: "OFFLINE_SYNC" }, answers(first.questions.slice(0, 4), ["right"])),
      token,
    );
    const done = new Set(first.questions.slice(0, 4).map((q) => q.id));
    const next = await json<Pack & { unseen: number }>(
      "POST",
      "/v1/packs",
      { examPaperId: ids.paper, size: 20 },
      token,
    );
    expect(next.unseen).toBe(8); // the 4 answered ones only top the pack up
    expect(next.questions.filter((q) => !done.has(q.id))).toHaveLength(8);
  });
});

describe("maths", () => {
  it("serves maths as SVG, rendering it once for questions that predate rendering", async () => {
    const token = await anonymous();
    const q = await runtime.db.question.create({
      data: {
        origin: "MANUAL",
        status: "PUBLISHED",
        difficulty: "EASY",
        correctOption: 0,
        contentHash: "math-question",
        translations: {
          create: [
            { language: "EN", stem: "If $x^2 = 49$, what is $x$?", options: ["7", "6", "5", "4"] },
          ],
        },
        topics: { create: { topicId: ids.pct! } },
      },
    });
    const set = await json<{
      questions: Array<{
        id: string;
        translations: { en: { math: Record<string, { svg: string }> } };
      }>;
    }>("POST", "/v1/practice", { topicId: ids.pct, count: 50 }, token);
    const served = set.questions.find((x) => x.id === q.id)!;
    expect(Object.keys(served.translations.en.math)).toEqual(["I:x^2 = 49", "I:x"]);
    expect(served.translations.en.math["I:x"]!.svg).toMatch(/^<svg/);
    const stored = await runtime.db.questionTranslation.findFirstOrThrow({
      where: { questionId: q.id },
    });
    expect(stored.renderedMath).not.toBeNull();
    await runtime.db.question.delete({ where: { id: q.id } });
  });
});

describe("daily quiz and home", () => {
  it("serves today's quiz, accepts only its questions, and shows it done on home", async () => {
    const now = Date.now();
    const quiz = await runtime.db.quiz.create({
      data: {
        kind: "DAILY",
        status: "PUBLISHED",
        examPaperId: ids.paper,
        questionCount: 3,
        availableFrom: new Date(now - 3_600_000),
        availableUntil: new Date(now + 3_600_000),
        questions: {
          create: qids.slice(0, 3).map((questionId, position) => ({ questionId, position })),
        },
      },
    });
    const token = await anonymous();
    await json(
      "PUT",
      "/v1/me/target-exams",
      { papers: [{ examPaperId: ids.paper, isPrimary: true }] },
      token,
    );

    const daily = await json<{
      questions: Array<{ id: string; correctOption: number }>;
      done: unknown;
    }>("GET", `/v1/daily-quiz?paperId=${ids.paper}`, undefined, token);
    expect(daily.questions.map((q) => q.id)).toEqual(qids.slice(0, 3));
    expect(daily.done).toBeNull();

    const outside = answers([{ id: qids[5]!, correctOption: 1 }], ["right"]);
    expect(
      (
        await app(
          "POST",
          "/v1/attempts",
          attempt({ kind: "QUIZ", quizId: quiz.id }, outside),
          token,
        )
      ).status,
    ).toBe(422);
    await json(
      "POST",
      "/v1/attempts",
      attempt({ kind: "QUIZ", quizId: quiz.id }, answers(daily.questions, ["right"])),
      token,
    );

    const home = await json<{
      dailyQuiz: { done: boolean };
      today: { answered: number; goal: number };
      streak: { current: number };
      paper: { id: string };
    }>("GET", "/v1/home", undefined, token);
    expect(home).toMatchObject({
      dailyQuiz: { done: true },
      // A quiz is not daily practice: only the daily mix counts towards the day's goal.
      // Basic: the day's goal is the plan's daily limit.
      today: { answered: 0, goal: 15 },
      streak: { current: 1 },
      paper: { id: ids.paper },
    });
  });
});

describe("study and daily practice", () => {
  it("serves a topic's questions in sets outside the daily limit, and reviews today's practice", async () => {
    const token = await anonymous();
    const study = await json<{
      oneTopic: boolean;
      subjects: Array<{ id: string; free: number; done: number; topics: Array<{ id: string }> }>;
    }>("GET", `/v1/study?papers=${ids.paper}`, undefined, token);
    expect(study.oneTopic).toBe(true);
    expect(study.subjects).toMatchObject([
      {
        id: ids.maths,
        free: 12,
        done: 0,
        freeTopicId: null,
        topics: [{ id: ids.pct, free: 12, done: 0, locked: false }],
      },
    ]);

    const set = await json<{ questions: Array<{ id: string; correctOption: number }> }>(
      "POST",
      "/v1/study/start",
      { paperIds: [ids.paper], topicId: ids.pct },
      token,
    );
    expect(set.questions).toHaveLength(10);
    await json(
      "POST",
      "/v1/attempts",
      attempt(
        { examPaperId: ids.paper, subjectId: ids.maths, topicId: ids.pct },
        answers(set.questions.slice(0, 4), ["right", "wrong"]),
      ),
      token,
    );
    // Attempted questions don't come back in Study: the next set starts with the six not yet
    // answered, then the topic's next two. A subject set is the free topic's (Basic).
    const again = await json<{ questions: Array<{ id: string }> }>(
      "POST",
      "/v1/study/start",
      { paperIds: [ids.paper], subjectId: ids.maths },
      token,
    );
    expect(again.questions).toHaveLength(8);
    expect(again.questions.slice(0, 6).map((q) => q.id)).toEqual(
      set.questions.slice(4).map((q) => q.id),
    );
    const after = await json<{ subjects: Array<{ done: number }> }>(
      "GET",
      `/v1/study?papers=${ids.paper}`,
      undefined,
      token,
    );
    expect(after.subjects[0]!.done).toBe(4);
    // Study is free: it is neither daily practice nor used from the day's allowance.
    expect(await json("GET", "/v1/daily", undefined, token)).toEqual({
      answered: 0,
      goal: 15,
      done: false,
    });
    const usage = await runtime.db.dailyUsage.findFirst({ select: { questionsAnswered: true } });
    expect(usage?.questionsAnswered).toBe(0);

    const daily = set.questions.slice(4, 7);
    await json(
      "POST",
      "/v1/attempts",
      attempt({ daily: true }, answers(daily, ["right", "wrong", "skip"])),
      token,
    );
    expect(await json("GET", "/v1/daily", undefined, token)).toMatchObject({ answered: 2 });
    const review = await json<{
      items: Array<{ question: { id: string }; selected: number | null; correct: boolean | null }>;
    }>("GET", "/v1/daily/review", undefined, token);
    expect(review.items.map((i) => [i.question.id, i.correct])).toEqual([
      [daily[0]!.id, true],
      [daily[1]!.id, false],
      [daily[2]!.id, null],
    ]);

    // Revision by topic and subject: everything attempted there, from Study and from daily
    // practice, wrong first, then skipped, then right; each with the last answer.
    const q = set.questions;
    const forTopic = await json<{
      items: Array<{ question: { id: string }; selected: number | null; correct: boolean | null }>;
    }>("GET", `/v1/study/revision?papers=${ids.paper}&topicId=${ids.pct}`, undefined, token);
    // Answers sent together share a time, so order within each group isn't fixed.
    const group = (from: number, to: number) =>
      forTopic.items
        .slice(from, to)
        .map((i) => i.question.id)
        .sort();
    expect(forTopic.items.map((i) => i.correct)).toEqual([
      false,
      false,
      false,
      null,
      true,
      true,
      true,
    ]);
    expect(group(0, 2)).toEqual([q[1]!.id, q[3]!.id].sort());
    expect(group(2, 3)).toEqual([q[5]!.id]);
    expect(group(3, 4)).toEqual([q[6]!.id]);
    expect(group(4, 7)).toEqual([q[0]!.id, q[2]!.id, q[4]!.id].sort());
    const firstRight = forTopic.items[4]!;
    expect(firstRight.selected).toBe(q.find((x) => x.id === firstRight.question.id)!.correctOption);
    const forSubject = await json<{ items: unknown[] }>(
      "GET",
      `/v1/study/revision?papers=${ids.paper}&subjectId=${ids.maths}`,
      undefined,
      token,
    );
    expect(forSubject.items).toHaveLength(7);
    const counts = await json<{
      subjects: Array<{ attempted: number; topics: Array<{ attempted: number }> }>;
    }>("GET", `/v1/study?papers=${ids.paper}`, undefined, token);
    expect(counts.subjects[0]).toMatchObject({ attempted: 7, topics: [{ attempted: 7 }] });
    expect(
      (await app("GET", `/v1/study/revision?papers=${ids.paper}`, undefined, token)).status,
    ).toBe(400);
  });
});

describe("progress", () => {
  it("analyses practice in the exam: questions a day, accuracy, the syllabus and focus", async () => {
    const token = await anonymous();
    // The analysis comes with Pro.
    const basic = await json<{ error: string; feature: string }>(
      "GET",
      "/v1/progress",
      undefined,
      token,
      402,
    );
    expect(basic).toEqual({ error: "PRO_REQUIRED", feature: "PROGRESS" });
    const me = await json<{ id: string }>("GET", "/v1/me", undefined, token);
    await runtime.db.entitlement.create({
      data: {
        userId: me.id,
        tier: "PRO",
        source: "STAFF_GRANT",
        startsAt: new Date(Date.now() - 1000),
        endsAt: new Date(Date.now() + 86_400_000),
      },
    });
    await runtime.redis.del(`access:${me.id}`);
    // Without an exam there is nothing to analyse.
    expect((await app("GET", "/v1/progress", undefined, token)).status).toBe(404);
    await json(
      "PUT",
      "/v1/me/target-exams",
      { papers: [{ examPaperId: ids.paper, isPrimary: true }] },
      token,
    );
    const empty = await json<{
      readiness: { score: number | null; label: string };
      coverage: { notStarted: number };
      focus: Array<{ reason: string }>;
    }>("GET", "/v1/progress?days=7", undefined, token);
    expect(empty.readiness).toMatchObject({ score: null, label: "NOT_STARTED" });
    expect(empty.coverage.notStarted).toBe(1);
    expect(empty.focus).toMatchObject([{ reason: "NOT_STARTED" }]);
    expect((await app("GET", "/v1/progress?days=9", undefined, token)).status).toBe(400);

    const set = await json<{ questions: Array<{ id: string; correctOption: number }> }>(
      "POST",
      "/v1/study/start",
      { paperIds: [ids.paper], topicId: ids.pct },
      token,
    );
    // Five answered (two right, one of them a guess) and one skipped.
    await json(
      "POST",
      "/v1/attempts",
      attempt(
        { examPaperId: ids.paper, subjectId: ids.maths, topicId: ids.pct },
        answers(set.questions.slice(0, 6), ["right", "wrong", "wrong", "guess", "wrong", "skip"]),
      ),
      token,
    );
    const p = await json<{
      paper: { id: string };
      days: number;
      period: {
        answered: number;
        correct: number;
        wrong: number;
        skipped: number;
        accuracy: number;
        activeDays: number;
        series: Array<{ answered: number }>;
      };
      coverage: {
        weak: number;
        subjects: Array<{
          attempted: number;
          topics: Array<{ status: string; attempted: number }>;
        }>;
      };
      guesses: { guessed: number; guessedRight: number };
      revision: { mistakes: number };
      focus: Array<{ topicId: string; reason: string }>;
      difficulty: Array<{ answered: number }>;
    }>("GET", `/v1/progress?paperId=${ids.paper}&days=7`, undefined, token);
    expect(p.paper.id).toBe(ids.paper);
    expect(p.period).toMatchObject({
      answered: 5,
      correct: 2,
      wrong: 3,
      skipped: 1,
      accuracy: 40,
      activeDays: 1,
    });
    expect(p.period.series).toHaveLength(7);
    expect(p.period.series.at(-1)!.answered).toBe(5);
    expect(p.coverage.weak).toBe(1);
    expect(p.coverage.subjects[0]!.topics[0]).toMatchObject({ status: "WEAK", attempted: 6 });
    expect(p.guesses).toMatchObject({ guessed: 1, guessedRight: 1 });
    expect(p.revision.mistakes).toBe(3);
    expect(p.focus).toMatchObject([{ topicId: ids.pct, reason: "WEAK" }]);
    expect(p.difficulty.reduce((n, d) => n + d.answered, 0)).toBe(5);

    const tests = await json<{ results: unknown[]; summary: null }>(
      "GET",
      "/v1/progress/tests",
      undefined,
      token,
    );
    expect(tests).toMatchObject({ results: [], summary: null });
    const fitness = await json<{ period: { activeDays: number; series: unknown[] } }>(
      "GET",
      "/v1/progress/fitness?days=30",
      undefined,
      token,
    );
    expect(fitness.period.activeDays).toBe(0);
    expect(fitness.period.series).toHaveLength(30);
  });
});

describe("signing in keeps what was done anonymously", () => {
  async function verifyPhone(token: string, phoneNumber: string) {
    await json("POST", "/api/auth/phone-number/send-otp", { phoneNumber }, token);
    const res = await app(
      "POST",
      "/api/auth/phone-number/verify",
      { phoneNumber, code: sentCodes.get(phoneNumber) },
      token,
    );
    expect(res.status).toBe(200);
    return res.headers.get("set-auth-token")!;
  }

  it("moves progress to a new phone account and removes the anonymous one", async () => {
    const token = await anonymous();
    await json("PUT", "/v1/me/profile", { dailyGoalQuestions: 40 }, token);
    await json(
      "PUT",
      "/v1/me/target-exams",
      { papers: [{ examPaperId: ids.paper, isPrimary: true }] },
      token,
    );
    const set = await json<{ questions: Array<{ id: string; correctOption: number }> }>(
      "POST",
      "/v1/practice",
      { examPaperId: ids.paper, count: 5 },
      token,
    );
    await json("POST", "/v1/attempts", attempt({}, answers(set.questions, ["wrong"])), token);
    const anonymousId = (await json<{ id: string }>("GET", "/v1/me", undefined, token)).id;

    const signedIn = await verifyPhone(token, "+919876543210");
    const me = await json<{
      id: string;
      isAnonymous: boolean;
      phoneNumber: string;
      profile: { dailyGoalQuestions: number };
      targets: unknown[];
    }>("GET", "/v1/me", undefined, signedIn);
    expect(me).toMatchObject({
      isAnonymous: false,
      phoneNumber: "+919876543210",
      profile: { dailyGoalQuestions: 40 },
    });
    expect(me.targets).toHaveLength(1);
    expect(me.id).not.toBe(anonymousId);
    expect(await runtime.db.user.count({ where: { id: anonymousId } })).toBe(0);
    expect(await runtime.db.attempt.count({ where: { userId: me.id } })).toBe(1);
    expect(await runtime.db.userQuestionState.count({ where: { userId: me.id } })).toBe(5);
    const revision = await json<{ mistakes: number }>("GET", "/v1/revision", undefined, signedIn);
    expect(revision.mistakes).toBe(5);
  });

  it("merges into an existing account: the account's settings win, memories combine", async () => {
    // First install: signs in, sets a goal, answers a question correctly.
    const first = await anonymous();
    const account = await verifyPhone(first, "+919812345678");
    await json("PUT", "/v1/me/profile", { dailyGoalQuestions: 60 }, account);
    await json(
      "POST",
      "/v1/attempts",
      attempt({}, answers([{ id: qids[0]!, correctOption: 1 }], ["right"])),
      account,
    );

    // New phone: anonymous practice on the same question (wrong) and another one.
    const second = await anonymous();
    await json("PUT", "/v1/me/profile", { dailyGoalQuestions: 10 }, second);
    await json(
      "POST",
      "/v1/attempts",
      attempt(
        {},
        answers(
          [
            { id: qids[0]!, correctOption: 1 },
            { id: qids[1]!, correctOption: 1 },
          ],
          ["wrong"],
        ),
      ),
      second,
    );
    const back = await verifyPhone(second, "+919812345678");

    const me = await json<{
      profile: { dailyGoalQuestions: number };
      stats: { totalAnswered: number };
    }>("GET", "/v1/me", undefined, back);
    expect(me.profile.dailyGoalQuestions).toBe(60);
    expect(me.stats.totalAnswered).toBe(3);
    const state = await runtime.db.userQuestionState.findMany({ orderBy: { lastSeenAt: "asc" } });
    expect(state).toHaveLength(2);
    const shared = state.find((s) => s.questionId === qids[0])!;
    expect(shared).toMatchObject({
      seenCount: 2,
      correctCount: 1,
      wrongCount: 1,
      lastCorrect: false,
    });
  });
});

describe("Basic plan limits", () => {
  it("opens one Study topic per subject, switchable after the waiting time", async () => {
    const ratio = await runtime.db.topic.create({
      data: {
        subjectId: ids.maths!,
        slug: "ratio",
        nameEn: "Ratio",
        path: "maths/ratio",
        depth: 1,
      },
    });
    const subject = await runtime.db.syllabusSubject.findFirstOrThrow({
      where: { subjectId: ids.maths! },
    });
    await runtime.db.syllabusTopic.create({
      data: { syllabusSubjectId: subject.id, topicId: ratio.id },
    });
    const token = await anonymous();
    const start = (topicId: string, extra = {}, status = 200) =>
      json<{ questions?: unknown[]; error?: string; freeTopicId?: string; canSwitch?: boolean }>(
        "POST",
        "/v1/study/start",
        { paperIds: [ids.paper], topicId, ...extra },
        token,
        status,
      );
    // A subject set needs a free topic first.
    expect(
      await json(
        "POST",
        "/v1/study/start",
        { paperIds: [ids.paper], subjectId: ids.maths },
        token,
        402,
      ),
    ).toMatchObject({ feature: "STUDY_TOPIC", needsChoice: true });
    // The first topic opened becomes the free one; the other is locked.
    await start(ids.pct!);
    const locked = await start(ratio.id, {}, 402);
    expect(locked).toMatchObject({ error: "PRO_REQUIRED", freeTopicId: ids.pct, canSwitch: false });
    const study = await json<{
      subjects: Array<{ freeTopicId: string; topics: Array<{ id: string; locked: boolean }> }>;
    }>("GET", `/v1/study?papers=${ids.paper}`, undefined, token);
    expect(study.subjects[0]!.freeTopicId).toBe(ids.pct);
    expect(study.subjects[0]!.topics.find((t) => t.id === ratio.id)!.locked).toBe(true);
    // 30 days later the student may switch (asking for it explicitly).
    await runtime.db.freeChoice.updateMany({
      data: { chosenAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    expect(await start(ratio.id, {}, 402)).toMatchObject({ canSwitch: true });
    await start(ratio.id, { switchTopic: true });
    expect(await start(ids.pct!, {}, 402)).toMatchObject({ freeTopicId: ratio.id });
    await runtime.db.topic.delete({ where: { id: ratio.id } }).catch(() => undefined);
  });

  it("keeps mock tests for Pro and counts quizzes a week", async () => {
    const token = await anonymous();
    // Three challenges a week at most, one a day: the second today is refused.
    const first = await app(
      "POST",
      "/v1/challenges",
      { examPaperId: ids.paper, questionCount: 5 },
      token,
    );
    expect(first.status).toBe(201);
    const second = await json<{ feature: string; limit: string }>(
      "POST",
      "/v1/challenges",
      { examPaperId: ids.paper, questionCount: 5 },
      token,
      402,
    );
    expect(second).toMatchObject({ feature: "QUIZ_LIMIT", limit: "DAY" });
  });
});
