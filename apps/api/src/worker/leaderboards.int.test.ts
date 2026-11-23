import type { Queue } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import { createLogger } from "../logger.ts";
import { submitAttempt } from "../student/submit.ts";
import { handleEvent, snapshotFinishedPeriods } from "./jobs.ts";
import { boardKey, periodOf, readBoard, rebuildPeriod } from "./leaderboards.ts";
import { relayOutbox } from "./outbox.ts";

const { runtime, sentCodes } = createTestRuntime();
const logger = createLogger({ LOG_LEVEL: "fatal", NODE_ENV: "test", SERVICE_INSTANCE: "test" });
const deps = { db: runtime.db, redis: runtime.redis, logger };
const ids: Record<string, string> = {};
const users: Record<"asha" | "bina" | "guest" | "hidden" | "quiet", string> = {} as never;
let ashaToken = "";

/** A queue stand-in: the relay hands jobs over; the test runs them like the worker would. */
const handed: Array<{
  name: string;
  data: { payload: Record<string, unknown> };
  opts: { jobId: string };
}> = [];
const fakeQueue = {
  addBulk: async (jobs: typeof handed) => void handed.push(...jobs),
} as unknown as Queue;

async function drain() {
  await relayOutbox(runtime.db, fakeQueue);
  const jobs = handed.splice(0);
  for (const job of jobs) await handleEvent(deps, job.name, job.data.payload);
  return jobs;
}

async function practice(userId: string, questions: string[], correct: boolean[]) {
  const now = new Date().toISOString();
  return submitAttempt(runtime.db, userId, {
    clientAttemptId: crypto.randomUUID(),
    kind: "PRACTICE",
    quizId: null,
    examPaperId: ids.paper!,
    subjectId: null,
    topicId: null,
    mode: "MIXED",
    language: "EN",
    source: "ONLINE",
    startedAt: now,
    durationMs: 60_000,
    answers: questions.map((questionId, position) => ({
      questionId,
      position,
      selectedOption: correct[position] ? 0 : 1,
      guessed: false,
      timeMs: 10_000,
      changedCount: 0,
      answeredAt: now,
    })),
  });
}

const week = (
  paper = "all",
  subject = "all",
  scope: "GLOBAL" | "DISTRICT" = "GLOBAL",
  ref = "all",
) =>
  boardKey({
    period: "WEEKLY",
    periodKey: periodOf("WEEKLY", new Date()).key,
    scope,
    scopeRef: ref,
    paper,
    subject,
  });

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, questions, locations, outbox_events, leaderboard_snapshots RESTART IDENTITY CASCADE",
  );
  const db = runtime.db;
  const body = await db.recruitmentBody.create({ data: { code: "B", nameEn: "B" } });
  const exam = await db.exam.create({
    data: {
      code: "E",
      slug: "e",
      nameEn: "E",
      category: "POLICE",
      bodyId: body.id,
      isActive: true,
    },
  });
  const paper = await db.examPaper.create({
    data: { examId: exam.id, code: "P", nameEn: "P", isActive: true },
  });
  const maths = await db.subject.create({ data: { code: "MATHS", nameEn: "Maths" } });
  const gk = await db.subject.create({ data: { code: "GK", nameEn: "GK" } });
  const mt = await db.topic.create({
    data: { subjectId: maths.id, slug: "m", nameEn: "m", path: "maths/m", depth: 1 },
  });
  const gt = await db.topic.create({
    data: { subjectId: gk.id, slug: "g", nameEn: "g", path: "gk/g", depth: 1 },
  });
  const question = (topicId: string, difficulty: "EASY" | "MEDIUM", hash: string) =>
    db.question.create({
      data: {
        origin: "GENERATED",
        status: "PUBLISHED",
        difficulty,
        correctOption: 0,
        contentHash: hash,
        translations: { create: [{ language: "EN", stem: hash, options: ["a", "b"] }] },
        topics: { create: { topicId } },
      },
    });
  const q = [
    await question(mt.id, "EASY", "m1"),
    await question(mt.id, "EASY", "m2"),
    await question(gt.id, "MEDIUM", "g1"),
  ];
  const district = await db.location.create({
    data: { level: "DISTRICT", lgdCode: 7, nameEn: "Barpeta", nameAs: "বৰপেটা", path: "18/7" },
  });
  Object.assign(ids, {
    paper: paper.id,
    maths: maths.id,
    gk: gk.id,
    district: district.id,
    q0: q[0]!.id,
    q1: q[1]!.id,
    q2: q[2]!.id,
  });

  // Asha signs in through the app (her token is used for the API checks).
  const anon = (
    await runtime.app.request("/api/auth/sign-in/anonymous", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
  ).headers.get("set-auth-token")!;
  const post = (path: string, body: unknown, token: string) =>
    runtime.app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  await post("/api/auth/phone-number/send-otp", { phoneNumber: "+919811111111" }, anon);
  const verified = await post(
    "/api/auth/phone-number/verify",
    { phoneNumber: "+919811111111", code: sentCodes.get("+919811111111") },
    anon,
  );
  ashaToken = verified.headers.get("set-auth-token")!;
  const me = (await (
    await runtime.app.request("/v1/me", { headers: { Authorization: `Bearer ${ashaToken}` } })
  ).json()) as { id: string };
  users.asha = me.id;
  await runtime.app.request("/v1/me/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ashaToken}` },
    body: JSON.stringify({ displayName: "Asha", locationId: district.id }),
  });

  const make = async (
    name: string,
    extra: { isAnonymous?: boolean; visibility?: "PUBLIC" | "GROUPS_ONLY" | "HIDDEN" },
  ) => {
    const user = await db.user.create({
      data: { name, email: `${name}@t.test`, isAnonymous: extra.isAnonymous ?? false },
    });
    await db.studentProfile.create({
      data: {
        userId: user.id,
        displayName: name,
        leaderboardVisibility: extra.visibility ?? "PUBLIC",
      },
    });
    return user.id;
  };
  users.bina = await make("Bina", {});
  users.guest = await make("Guest", { isAnonymous: true });
  users.hidden = await make("Hidden", { visibility: "HIDDEN" });
  users.quiet = await make("Quiet", { visibility: "GROUPS_ONLY" });
});

afterAll(async () => {
  await runtime.close();
});

describe("leaderboards", () => {
  it("scores attempts from the outbox onto every board, once", async () => {
    await practice(users.asha, [ids.q0!, ids.q1!, ids.q2!], [true, true, true]); // 2 + 2 + 3 = 7
    await practice(users.bina, [ids.q0!, ids.q2!], [true, false]); // 2
    await practice(users.guest, [ids.q0!], [true]);
    await practice(users.hidden, [ids.q0!], [true]);
    await practice(users.quiet, [ids.q2!], [true]); // 3
    const jobs = await drain();
    expect(jobs.length).toBeGreaterThanOrEqual(5);

    const r = runtime.redis;
    expect(await r.zrevrange(week(), 0, -1, "WITHSCORES")).toEqual([
      users.asha,
      "7",
      users.quiet,
      "3",
      users.bina,
      "2",
    ]);
    expect(await r.zscore(week(ids.paper), users.asha)).toBe("7");
    expect(await r.zscore(week(ids.paper, ids.maths), users.asha)).toBe("4"); // split by subject
    expect(await r.zscore(week(ids.paper, ids.gk), users.asha)).toBe("3");
    expect(await r.zrevrange(week("all", "all", "DISTRICT", ids.district!), 0, -1)).toEqual([
      users.asha,
    ]);

    // The same events again (a retried job) change nothing.
    for (const job of jobs) await handleEvent(deps, job.name, job.data.payload);
    expect(await r.zscore(week(), users.asha)).toBe("7");
  });

  it("names only those who show their name, and always the student themself", async () => {
    const board = await readBoard(
      runtime.db,
      runtime.redis,
      {
        period: "WEEKLY",
        periodKey: periodOf("WEEKLY", new Date()).key,
        scope: "GLOBAL",
        scopeRef: "all",
        paper: "all",
        subject: "all",
      },
      users.bina,
    );
    expect(board.rows.map((r) => r.name)).toEqual(["Asha", "Aspirant", "Bina"]);
    expect(board.me).toEqual({ rank: 3, points: 2 });
    expect(board.total).toBe(3);
  });

  it("serves boards through the API, including the student's district", async () => {
    const get = async (query: string) =>
      (
        await runtime.app.request(`/v1/leaderboards?${query}`, {
          headers: { Authorization: `Bearer ${ashaToken}` },
        })
      ).json() as Promise<{
        rows: Array<{ name: string; district: { nameEn: string } | null }>;
        me: { rank: number };
        place: { nameEn: string } | null;
      }>;
    const global = await get("scope=GLOBAL&period=WEEKLY");
    expect(global.me.rank).toBe(1);
    expect(global.rows[0]).toMatchObject({ name: "Asha", district: { nameEn: "Barpeta" } });
    const local = await get(`scope=DISTRICT&period=ALL_TIME&paperId=${ids.paper}`);
    expect(local.place).toMatchObject({ nameEn: "Barpeta" });
    expect(local.rows).toHaveLength(1);
    const noBlock = await runtime.app.request("/v1/leaderboards?scope=BLOCK", {
      headers: { Authorization: `Bearer ${ashaToken}` },
    });
    expect(noBlock.status).toBe(422);
  });

  it("freezes finished periods and rebuilds boards from the database", async () => {
    // Five minutes after tonight's midnight (IST): today's boards always freeze; this week's and
    // this month's only if tomorrow is a Monday or the 1st.
    const tomorrow = new Date(periodOf("DAILY", new Date()).end.getTime() + 5 * 60_000);
    const saved = await snapshotFinishedPeriods(deps, tomorrow);
    expect(saved.DAILY).toBeGreaterThan(0);
    const snapshot = await runtime.db.leaderboardSnapshot.findFirstOrThrow({
      where: { scope: "GLOBAL", period: "DAILY", examPaperId: null, subjectId: null },
      include: { entries: { orderBy: { rank: "asc" } } },
    });
    expect(snapshot.entries.map((e) => e.points)).toEqual([7, 3, 2]);
    expect((await snapshotFinishedPeriods(deps, tomorrow)).DAILY).toBe(0); // idempotent

    const before = await runtime.redis.zrevrange(week(ids.paper, ids.maths), 0, -1, "WITHSCORES");
    for (const key of await runtime.redis.keys("lb:WEEKLY:*")) await runtime.redis.del(key);
    await rebuildPeriod(runtime.db, runtime.redis, "WEEKLY", new Date());
    expect(await runtime.redis.zrevrange(week(ids.paper, ids.maths), 0, -1, "WITHSCORES")).toEqual(
      before,
    );
    expect(await runtime.redis.zscore(week(), users.asha)).toBe("7");
  });
});
