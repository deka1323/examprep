import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
const ids: Record<string, string> = {};
const byTopic: Record<string, string[]> = {};
let pyqId = "";
let staffCookie = "";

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
  return res.headers.get("set-auth-token")!;
}

/** Two exams sharing Assam GK: Constable (maths + GK) and ADRE (GK + English). */
async function seed() {
  const db = runtime.db;
  const body = await db.recruitmentBody.create({ data: { code: "SLPRB", nameEn: "SLPRB" } });
  const exam = async (code: string, nameEn: string) =>
    db.exam.create({
      data: {
        code,
        slug: code.toLowerCase().replaceAll("_", "-"),
        nameEn,
        category: "POLICE",
        bodyId: body.id,
        isActive: true,
      },
    });
  const constable = await exam("POLICE_CONSTABLE", "Assam Police Constable");
  const adre = await exam("ADRE_3", "ADRE Grade III");
  const pc = await db.examPaper.create({
    data: { examId: constable.id, code: "UB", nameEn: "Constable (UB)", isActive: true },
  });
  const ad = await db.examPaper.create({
    data: { examId: adre.id, code: "GRADUATE", nameEn: "Graduate", isActive: true },
  });
  const subject = (code: string) => db.subject.create({ data: { code, nameEn: code } });
  const [maths, gk, english] = await Promise.all([
    subject("MATHS"),
    subject("GK"),
    subject("ENGLISH"),
  ]);
  const topic = (subjectId: string, path: string) =>
    db.topic.create({
      data: { subjectId, slug: path.split("/")[1]!, nameEn: path, path, depth: 1 },
    });
  const pct = await topic(maths.id, "maths/percentage");
  const assam = await topic(gk.id, "gk/assam");
  const grammar = await topic(english.id, "english/grammar");
  const syllabus = async (examPaperId: string, parts: Array<[string, string]>) => {
    const s = await db.syllabus.create({
      data: { examPaperId, version: 1, status: "PUBLISHED", totalQuestions: 100 },
    });
    for (const [subjectId, topicId] of parts) {
      await db.syllabusSubject.create({
        data: { syllabusId: s.id, subjectId, questionCount: 50, topics: { create: [{ topicId }] } },
      });
    }
  };
  await syllabus(pc.id, [
    [maths.id, pct.id],
    [gk.id, assam.id],
  ]);
  await syllabus(ad.id, [
    [gk.id, assam.id],
    [english.id, grammar.id],
  ]);
  let n = 0;
  for (const t of [pct, assam, grammar]) {
    byTopic[t.path] = [];
    for (let i = 0; i < 8; i++) {
      n += 1;
      const pyq = t.path === "gk/assam" && i === 0;
      const q = await db.question.create({
        data: {
          origin: pyq ? "PYQ_OFFICIAL" : "GENERATED",
          pyqYear: pyq ? 2023 : null,
          status: "PUBLISHED",
          difficulty: (["EASY", "MEDIUM"] as const)[i % 2]!,
          correctOption: 0,
          contentHash: `feed-${n}`,
          publishedAt: new Date(),
          translations: {
            create: [
              { language: "EN", stem: `${t.path} question ${i}`, options: ["a", "b", "c", "d"] },
            ],
          },
          topics: { create: { topicId: t.id } },
        },
      });
      byTopic[t.path]!.push(q.id);
      if (pyq) pyqId = q.id;
    }
  }
  Object.assign(ids, { pc: pc.id, ad: ad.id, maths: maths.id, gk: gk.id, assam: assam.id });
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, syllabi, questions, quizzes, outbox_events, audit_logs, app_config RESTART IDENTITY CASCADE",
  );
  await seed();
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  staffCookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
});

beforeEach(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE attempts, attempt_answers, user_question_states, user_stats, fitness_activities, fitness_logs, fitness_milestones, fitness_goals, fitness_profiles, pet_standards RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

interface Feed {
  items: Array<{
    question: { id: string; topic: { path: string } | null; pyqYear: number | null };
    paperIds: string[];
    reason: string;
  }>;
  papers: Array<{ id: string }>;
}

async function student(papers: string[] = []) {
  const token = await anonymous();
  if (papers.length) {
    await json(
      "PUT",
      "/v1/me/target-exams",
      { papers: papers.map((examPaperId, i) => ({ examPaperId, isPrimary: i === 0 })) },
      token,
    );
  }
  return token;
}

describe("previous years' papers", () => {
  it("shows the whole paper without answers, free of the daily limit", async () => {
    const db = runtime.db;
    const token = await student([ids.pc!]);
    for (let n = 0; n < 20; n++) {
      await db.question.create({
        data: {
          origin: "PYQ_OFFICIAL",
          pyqExamPaperId: ids.pc!,
          pyqYear: 2021,
          status: n === 19 ? "SUSPENDED" : "PUBLISHED",
          difficulty: "EASY",
          correctOption: 2,
          contentHash: `paper-${n}`,
          translations: {
            create: [
              {
                language: "EN",
                stem: `Printed ${n}: $x^2$`,
                options: ["a", "b", "c", "d"],
                explanation: "Because $y^3$",
              },
            ],
          },
        },
      });
    }
    const document = await db.sourceDocument.create({
      data: {
        url: "https://board.example/paper.pdf",
        kind: "PDF",
        contentHash: "paper-hash",
        storageKey: "sources/paper.pdf",
        file: { create: { bytes: Buffer.from("%PDF-1.7 paper") } },
      },
    });
    await db.pyqImport.create({
      data: {
        examPaperId: ids.pc!,
        year: 2021,
        paperUrl: "https://board.example/paper.pdf",
        status: "DONE",
        sourceDocumentId: document.id,
      },
    });
    try {
      const path = `/v1/papers/${ids.pc}/pyq/2021`;
      const paper = await json<{
        questions: Array<{ translations: { en: { stem: string; math: object } } }>;
        officialPdfs: string[];
        officialFiles: Array<{ id: string; sha256: string; sizeBytes: number }>;
      }>("GET", `${path}/paper`, undefined, token);
      expect(paper.questions.map((q) => q.translations.en.stem)).toEqual(
        Array.from({ length: 19 }, (_, n) => `Printed ${n}: $x^2$`),
      );
      expect(Object.keys(paper.questions[0]!.translations.en.math)).toEqual(["I:x^2"]);
      expect(paper.officialPdfs).toEqual(["https://board.example/paper.pdf"]);
      expect(paper.officialFiles).toEqual([
        { id: document.id, sha256: "paper-hash", sizeBytes: 14 },
      ]);
      const pdf = await runtime.app.request(`/v1/pyq-files/${document.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(pdf.headers.get("content-type")).toBe("application/pdf");
      expect(await pdf.text()).toBe("%PDF-1.7 paper");
      // Not a finished import: the file isn't for students.
      await db.pyqImport.updateMany({
        where: { sourceDocumentId: document.id },
        data: { status: "FAILED" },
      });
      await json("GET", `/v1/pyq-files/${document.id}`, undefined, token, 404);
      expect(JSON.stringify(paper)).not.toMatch(/correctOption|xplanation|Because|y\^3/);
      const practice = await json<{ questions: Array<{ correctOption: number }> }>(
        "GET",
        path,
        undefined,
        token,
      );
      expect(practice.questions[0]!.correctOption).toBe(2);
      await json("GET", `/v1/papers/${ids.pc}/pyq/2020/paper`, undefined, token, 404);
    } finally {
      await db.question.deleteMany({ where: { pyqExamPaperId: ids.pc! } });
      await db.pyqImport.deleteMany({ where: { examPaperId: ids.pc! } });
      await db.sourceDocument.delete({ where: { id: document.id } });
    }
  });
});

describe("feed", () => {
  it("asks for exams first", async () => {
    const token = await student();
    const res = await json<{ error: string }>("POST", "/v1/feed", {}, token, 422);
    expect(res.error).toBe("NO_EXAMS");
  });

  it("mixes all the student's exams and says which each question counts for", async () => {
    const token = await student([ids.pc!, ids.ad!]);
    // Basic (free) students answer 15 a day, so a bigger feed is cut to 15.
    const feed = await json<Feed>("POST", "/v1/feed", { count: 20 }, token);
    expect(feed.items).toHaveLength(15);
    expect(new Set(feed.items.map((i) => i.question.id)).size).toBe(15);
    expect(feed.papers.map((p) => p.id).sort()).toEqual([ids.pc, ids.ad].sort());
    const paths = new Set(feed.items.map((i) => i.question.topic!.path));
    expect(paths).toEqual(new Set(["maths/percentage", "gk/assam", "english/grammar"]));
    for (const item of feed.items) {
      const expected = {
        "maths/percentage": [ids.pc],
        "gk/assam": [ids.pc, ids.ad],
        "english/grammar": [ids.ad],
      }[item.question.topic!.path]!;
      expect(item.paperIds.sort()).toEqual([...expected].sort());
    }
    // Never three in a row from one topic while others are left.
    for (let i = 2; i < feed.items.length - 3; i++) {
      const window = feed.items.slice(i - 2, i + 1).map((x) => x.question.topic!.path);
      expect(new Set(window).size, window.join()).toBeGreaterThan(1);
    }
  });

  it("does not repeat what the phone already has", async () => {
    const token = await student([ids.pc!]);
    const first = await json<Feed>("POST", "/v1/feed", { count: 10 }, token);
    const exclude = first.items.map((i) => i.question.id);
    const second = await json<Feed>("POST", "/v1/feed", { count: 10, exclude }, token);
    expect(second.items.length).toBeGreaterThan(0);
    for (const item of second.items) expect(exclude).not.toContain(item.question.id);
  });

  it("narrows to one exam, a subject, a topic, or PYQs", async () => {
    const token = await student([ids.pc!, ids.ad!]);
    const onlyAdre = await json<Feed>("POST", "/v1/feed", { paperIds: [ids.ad], count: 10 }, token);
    expect(onlyAdre.items.every((i) => i.question.topic!.path !== "maths/percentage")).toBe(true);
    const gk = await json<Feed>("POST", "/v1/feed", { subjectId: ids.gk, count: 5 }, token);
    expect(gk.items.every((i) => i.question.topic!.path === "gk/assam")).toBe(true);
    const topic = await json<Feed>("POST", "/v1/feed", { topicIds: [ids.assam], count: 5 }, token);
    expect(topic.items.every((i) => i.question.topic!.path === "gk/assam")).toBe(true);
    const pyq = await json<Feed>("POST", "/v1/feed", { show: "PYQ", count: 5 }, token);
    expect(pyq.items.map((i) => i.question.id)).toEqual([pyqId]);
    expect(pyq.items[0]!.reason).toBe("PYQ");
  });

  it("brings mistakes back, and only in scope", async () => {
    const token = await student([ids.pc!, ids.ad!]);
    const wrong = byTopic["english/grammar"]![0]!;
    const now = new Date().toISOString();
    await json(
      "POST",
      "/v1/attempts",
      {
        clientAttemptId: crypto.randomUUID(),
        kind: "PRACTICE",
        language: "EN",
        startedAt: now,
        durationMs: 10_000,
        answers: [
          { questionId: wrong, position: 0, selectedOption: 2, timeMs: 5000, answeredAt: now },
        ],
      },
      token,
    );
    const mistakes = await json<Feed>("POST", "/v1/feed", { show: "MISTAKES", count: 5 }, token);
    expect(mistakes.items.map((i) => i.question.id)).toEqual([wrong]);
    const constableOnly = await json<Feed>(
      "POST",
      "/v1/feed",
      { show: "MISTAKES", paperIds: [ids.pc], count: 5 },
      token,
    );
    expect(constableOnly.items).toEqual([]);
  });
});

interface Overview {
  streak: number;
  todayLogs: Record<string, number>;
  week: { days: Array<{ date: string; distanceM: number; active: boolean }>; activeDays: number };
  milestones: { achieved: Array<{ code: string }>; next: Array<{ code: string }> };
  goals: Array<{ kind: string; target: number; progress: number }>;
  pet: Array<{
    paperId: string;
    genderNeeded: boolean;
    readiness: number | null;
    standards: Array<{ kind: string; best: number | null; met: boolean }>;
  }>;
}

const run = (extra: object = {}) => ({
  clientId: crypto.randomUUID(),
  kind: "RUN",
  source: "GPS",
  startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  movingSeconds: 960,
  elapsedSeconds: 1000,
  distanceM: 3200,
  polyline: "_p~iF~ps|U_ulLnnqC",
  splits: [300, 295, 300],
  bestEfforts: { "1600": 470 },
  ...extra,
});

describe("fitness", () => {
  it("logs sets once, counts them for the day, and unlocks milestones", async () => {
    const token = await student();
    const set = {
      clientId: crypto.randomUUID(),
      kind: "PULL_UPS",
      value: 7,
      loggedAt: new Date().toISOString(),
    };
    const first = await json<{ streak: number; milestones: string[]; log: { id: string } }>(
      "POST",
      "/v1/fitness/logs",
      set,
      token,
    );
    expect(first.streak).toBe(1);
    expect(first.milestones).toEqual(["FIRST_WORKOUT"]);
    const again = await json<{ log: { id: string }; milestones: string[] }>(
      "POST",
      "/v1/fitness/logs",
      set,
      token,
    );
    expect(again.log.id).toBe(first.log.id);
    const second = await json<{ milestones: string[] }>(
      "POST",
      "/v1/fitness/logs",
      { ...set, clientId: crypto.randomUUID(), value: 5 },
      token,
    );
    expect(second.milestones).toEqual(["PULL_UPS_DAY_10"]);
    const screen = await json<{ today: Array<{ value: number }>; bestDay: number; best: number }>(
      "GET",
      "/v1/fitness/logs?kind=PULL_UPS",
      undefined,
      token,
    );
    expect(screen.today.map((e) => e.value)).toEqual([7, 5]);
    expect(screen).toMatchObject({ best: 7, bestDay: 12 });
  });

  it("refuses impossible sets", async () => {
    const token = await student();
    await json(
      "POST",
      "/v1/fitness/logs",
      {
        clientId: crypto.randomUUID(),
        kind: "LONG_JUMP",
        value: 1200,
        loggedAt: new Date().toISOString(),
      },
      token,
      400,
    );
  });

  it("records runs, flags vehicles, and summarises the week", async () => {
    const token = await student();
    const saved = await json<{ activity: { id: string; flagged: boolean }; milestones: string[] }>(
      "POST",
      "/v1/fitness/activities",
      run(),
      token,
    );
    expect(saved.activity.flagged).toBe(false);
    expect(saved.milestones).toEqual(
      expect.arrayContaining(["FIRST_WORKOUT", "RUN_1K", "RUN_1600_UNDER_8"]),
    );
    const bike = await json<{ activity: { flagged: boolean }; milestones: string[] }>(
      "POST",
      "/v1/fitness/activities",
      run({ distanceM: 12000, movingSeconds: 600, elapsedSeconds: 600, bestEfforts: null }),
      token,
    );
    expect(bike.activity.flagged).toBe(true);
    expect(bike.milestones).not.toContain("RUN_10K");

    const overview = await json<Overview>("GET", "/v1/fitness", undefined, token);
    expect(overview.streak).toBe(1);
    expect(overview.week.days).toHaveLength(7);
    expect(overview.week.days.at(-1)).toMatchObject({ distanceM: 15200, active: true });
    expect(overview.pet).toEqual([]);

    const detail = await json<{ polyline: string; splits: number[] }>(
      "GET",
      `/v1/fitness/activities/${saved.activity.id}`,
      undefined,
      token,
    );
    expect(detail.splits).toEqual([300, 295, 300]);
    expect(detail.polyline).toBe("_p~iF~ps|U_ulLnnqC");
  });

  it("keeps one streak for study and fitness days", async () => {
    const token = await student([ids.pc!]);
    const now = new Date().toISOString();
    const answered = await json<{ streak: number }>(
      "POST",
      "/v1/attempts",
      {
        clientAttemptId: crypto.randomUUID(),
        kind: "PRACTICE",
        language: "EN",
        startedAt: now,
        durationMs: 10_000,
        answers: [
          {
            questionId: byTopic["gk/assam"]![1]!,
            position: 0,
            selectedOption: 0,
            timeMs: 5000,
            answeredAt: now,
          },
        ],
      },
      token,
    );
    expect(answered.streak).toBe(1);
    const workout = await json<{ streak: number }>("POST", "/v1/fitness/activities", run(), token);
    expect(workout.streak).toBe(1);
  });

  it("sets goals and reports progress", async () => {
    const token = await student();
    await json(
      "PUT",
      "/v1/fitness/goals",
      { kind: "RUN", period: "DAY", target: 5000 },
      token,
      400,
    );
    await json("PUT", "/v1/fitness/goals", { kind: "RUN", period: "WEEK", target: 15000 }, token);
    await json("PUT", "/v1/fitness/goals", { kind: "PUSH_UPS", period: "DAY", target: 50 }, token);
    await json("POST", "/v1/fitness/activities", run(), token);
    const overview = await json<Overview>("GET", "/v1/fitness", undefined, token);
    expect(overview.goals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "RUN", target: 15000, progress: 3200 }),
        expect.objectContaining({ kind: "PUSH_UPS", target: 50, progress: 0 }),
      ]),
    );
  });

  it("compares bests with the exam's physical test, once gender is known", async () => {
    const token = await student([ids.pc!, ids.ad!]);
    const create = (body: object) =>
      jsonRequest(runtime, "POST", `/admin/v1/papers/${ids.pc}/pet-standards`, body, staffCookie);
    expect((await create({ kind: "RUN", minValue: 5 })).status).toBe(400);
    for (const body of [
      { kind: "RUN", gender: "MALE", distanceM: 1600, maxSeconds: 420, sortOrder: 1 },
      { kind: "RUN", gender: "FEMALE", distanceM: 1600, maxSeconds: 540, sortOrder: 2 },
      { kind: "LONG_JUMP", minValue: 400, sortOrder: 3 },
    ]) {
      expect((await create(body)).status).toBe(201);
    }
    await json("POST", "/v1/fitness/activities", run(), token);
    await json(
      "POST",
      "/v1/fitness/logs",
      {
        clientId: crypto.randomUUID(),
        kind: "LONG_JUMP",
        value: 360,
        loggedAt: new Date().toISOString(),
      },
      token,
    );
    const before = await json<Overview>("GET", "/v1/fitness", undefined, token);
    expect(before.pet).toHaveLength(1);
    expect(before.pet[0]).toMatchObject({ paperId: ids.pc, genderNeeded: true, readiness: null });
    expect(before.pet[0]!.standards).toHaveLength(3);

    await json("PUT", "/v1/fitness/profile", { gender: "FEMALE" }, token);
    const after = await json<Overview>("GET", "/v1/fitness", undefined, token);
    const pet = after.pet[0]!;
    expect(pet.genderNeeded).toBe(false);
    expect(pet.standards.map((s) => [s.kind, s.best, s.met])).toEqual([
      ["RUN", 470, true],
      ["LONG_JUMP", 360, false],
    ]);
    expect(pet.readiness).toBe(95);
  });
});
