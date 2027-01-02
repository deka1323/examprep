import type { Database } from "@examprep/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import {
  advanceDue,
  answerLive,
  createLive,
  joinLive,
  LiveError,
  startLive,
  type Emitter,
} from "./engine.ts";

// The engine without its server: the clock is ours, so a crash can be put at an exact step.
const { runtime } = createTestRuntime();
const { db, redis } = runtime;
const ids: Record<string, string> = {};
const silent: Emitter = { toGame: () => undefined, toPlayer: () => undefined };

async function student(name: string) {
  const user = await db.user.create({
    data: {
      name,
      email: `${name.toLowerCase()}@live.test`,
      profile: { create: { displayName: name } },
    },
  });
  return user.id;
}

async function questions(topicId: string, difficulty: "EASY" | "MEDIUM" | "HARD", n: number) {
  for (let i = 0; i < n; i++)
    await db.question.create({
      data: {
        origin: "GENERATED",
        status: "PUBLISHED",
        difficulty,
        correctOption: 2,
        contentHash: `${topicId}-${difficulty}-${i}`,
        translations: {
          create: [
            { language: "EN", stem: `Q${i}`, options: ["a", "b", "c", "d"], explanation: "c" },
          ],
        },
        topics: { create: { topicId } },
      },
    });
}

/** A lobby with Riya (host) and Bikash in it. */
async function lobby(scope: { examPaperId?: string; subjectId?: string; topicId?: string }, n = 3) {
  const game = await createLive(db, redis, {
    hostId: ids.riya!,
    ...scope,
    questionCount: n,
    perQuestionSec: 15,
  });
  for (const userId of [ids.riya!, ids.bikash!])
    await joinLive(db, redis, silent, { code: game.joinCode, userId });
  return game;
}

/** The questions a started game plays. */
async function played(sessionId: string) {
  const session = await db.liveSession.findUniqueOrThrow({
    where: { id: sessionId },
    include: { quiz: { include: { questions: { include: { question: true } } } } },
  });
  return session.quiz.questions.map((q) => q.question);
}

const field = (id: string, name: string) => redis.hget(`live:${id}:state`, name);
const score = async (id: string, userId: string) =>
  Number(await redis.zscore(`live:${id}:scores`, userId));
/** Runs the engine at the moment the game's next step is due. */
async function step(id: string, emit: Emitter = silent, database: Database = db) {
  const due = Number(await redis.zscore("live:due", id));
  const errors: unknown[] = [];
  await advanceDue(database, redis, emit, new Date(due), (error) => errors.push(error));
  return errors;
}
async function answer(sessionId: string, userId: string, option: number, secondsIn = 0) {
  const index = Number(await field(sessionId, "index"));
  const openedAt = Number(await field(sessionId, "endsAt")) - 15_000;
  return answerLive(
    redis,
    silent,
    { sessionId, userId, index, option },
    new Date(openedAt + secondsIn * 1000),
  );
}

/** Plays to the last reveal: Riya always right at once, Bikash always wrong. */
async function playToTheEnd(sessionId: string, total: number) {
  await startLive(db, redis, silent, { sessionId, userId: ids.riya! });
  for (let i = 0; i < total; i++) {
    await step(sessionId); // opens the question
    await answer(sessionId, ids.riya!, 2);
    await answer(sessionId, ids.bikash!, 0);
    await step(sessionId); // reveal
  }
  expect(await field(sessionId, "phase")).toBe("reveal");
}

beforeAll(async () => {
  await redis.flushdb();
  await db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, questions, quizzes, live_sessions, outbox_events RESTART IDENTITY CASCADE",
  );
  ids.riya = await student("Riya");
  ids.bikash = await student("Bikash");
  const subject = await db.subject.create({ data: { code: "HIST", nameEn: "History" } });
  const topic = (slug: string) =>
    db.topic.create({
      data: { subjectId: subject.id, slug, nameEn: slug, path: `hist/${slug}`, depth: 1 },
    });
  const [ahom, modern, tiny] = [await topic("ahom"), await topic("modern"), await topic("tiny")];
  for (const level of ["EASY", "MEDIUM", "HARD"] as const) {
    await questions(ahom.id, level, 8);
    await questions(modern.id, level, 8);
  }
  await questions(tiny.id, "EASY", 2);
  const body = await db.recruitmentBody.create({ data: { code: "SLRC", nameEn: "SLRC" } });
  const exam = await db.exam.create({
    data: {
      bodyId: body.id,
      code: "ADRE",
      slug: "adre",
      nameEn: "Assam Direct Recruitment",
      shortNameEn: "ADRE",
      category: "GENERAL_ADMINISTRATION",
      papers: { create: { code: "WRITTEN", nameEn: "Written", qualificationLevel: "GRADUATE" } },
    },
    include: { papers: true },
  });
  const paper = exam.papers[0]!;
  await db.syllabus.create({
    data: {
      examPaperId: paper.id,
      version: 1,
      status: "PUBLISHED",
      subjects: {
        create: {
          subjectId: subject.id,
          topics: {
            create: [
              { topicId: ahom.id, weight: 1, maxDifficulty: "MEDIUM" },
              { topicId: modern.id, weight: 1, maxDifficulty: "HARD" },
            ],
          },
        },
      },
    },
  });
  Object.assign(ids, {
    subject: subject.id,
    ahom: ahom.id,
    modern: modern.id,
    tiny: tiny.id,
    paper: paper.id,
  });
});

afterAll(() => runtime.close());

describe("choosing a game's questions", () => {
  it("picks them at the start, in a fixed mix, for the whole exam, a subject or a topic", async () => {
    for (const scope of [
      { examPaperId: ids.paper },
      { examPaperId: ids.paper, subjectId: ids.subject },
      { examPaperId: ids.paper, subjectId: ids.subject, topicId: ids.modern },
    ]) {
      const game = await lobby(scope, 10);
      expect(await played(game.sessionId)).toHaveLength(0);
      await startLive(db, redis, silent, { sessionId: game.sessionId, userId: ids.riya! });
      const mix = (await played(game.sessionId)).map((q) => q.difficulty);
      const count = (level: string) => mix.filter((d) => d === level).length;
      expect([count("EASY"), count("MEDIUM"), count("HARD")]).toEqual([4, 4, 2]);
    }
  });

  it("keeps a topic within the exam's difficulty ceiling", async () => {
    const game = await lobby({ examPaperId: ids.paper, topicId: ids.ahom }, 10);
    await startLive(db, redis, silent, { sessionId: game.sessionId, userId: ids.riya! });
    const picked = await played(game.sessionId);
    expect(picked).toHaveLength(10);
    expect(picked.some((q) => q.difficulty === "HARD")).toBe(false);
  });

  it("prefers questions nobody in the game has met, not only the host", async () => {
    const modern = await db.question.findMany({
      where: { topics: { some: { topicId: ids.modern } } },
      select: { id: true, difficulty: true },
    });
    // Between them they have met all but 5 (2 easy, 2 medium, 1 hard).
    const fresh = [
      ...modern.filter((q) => q.difficulty === "EASY").slice(0, 2),
      ...modern.filter((q) => q.difficulty === "MEDIUM").slice(0, 2),
      ...modern.filter((q) => q.difficulty === "HARD").slice(0, 1),
    ].map((q) => q.id);
    const met = modern.filter((q) => !fresh.includes(q.id));
    await db.userQuestionState.createMany({
      data: met.map((q, i) => ({
        userId: i % 2 ? ids.riya! : ids.bikash!,
        questionId: q.id,
        seenCount: 1,
        firstSeenAt: new Date(),
        lastSeenAt: new Date(),
      })),
    });
    const game = await lobby({ topicId: ids.modern }, 5);
    await startLive(db, redis, silent, { sessionId: game.sessionId, userId: ids.riya! });
    expect((await played(game.sessionId)).map((q) => q.id).sort()).toEqual([...fresh].sort());
    await db.userQuestionState.deleteMany();
  });

  it("tells everyone in the lobby what they will play, and refuses a topic that is too small", async () => {
    const game = await lobby({ examPaperId: ids.paper, topicId: ids.modern }, 5);
    const seen = await joinLive(db, redis, silent, { code: game.joinCode, userId: ids.bikash! });
    expect(seen).toMatchObject({
      total: 5,
      perQuestionSec: 15,
      about: { exam: { nameEn: "ADRE" }, focus: { nameEn: "modern" } },
    });
    await expect(lobby({ topicId: ids.tiny })).rejects.toMatchObject({ code: "TOO_FEW_QUESTIONS" });
  });

  it("starts once however often Start is tapped", async () => {
    const game = await lobby({ topicId: ids.modern }, 5);
    const start = () =>
      startLive(db, redis, silent, { sessionId: game.sessionId, userId: ids.riya! });
    const results = await Promise.allSettled([start(), start(), start()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results)
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(LiveError);
    expect(await played(game.sessionId)).toHaveLength(5);
  });
});

describe("a crash between steps", () => {
  it("leaves the game due, so another instance carries on", async () => {
    const game = await lobby({ topicId: ids.modern });
    const id = game.sessionId;
    await startLive(db, redis, silent, { sessionId: id, userId: ids.riya! });
    // An instance took the game and died before moving it: its lock is all that is left.
    await redis.set(`live:${id}:lock`, "dead", "PX", 15_000);
    await step(id);
    expect(await field(id, "phase")).toBe("countdown");
    expect(await redis.zscore("live:due", id)).not.toBeNull();
    await redis.del(`live:${id}:lock`); // the lock runs out
    await step(id);
    expect(await field(id, "phase")).toBe("question");
  });

  it("never adds points twice, even when two instances reveal the same question", async () => {
    const game = await lobby({ topicId: ids.modern });
    const id = game.sessionId;
    await startLive(db, redis, silent, { sessionId: id, userId: ids.riya! });
    await step(id);
    await answer(id, ids.riya!, 2, 3); // right after 3 of 15 s: 500 + 400
    await answer(id, ids.bikash!, 2, 9); // right after 9 s: 500 + 200
    // The second instance gets in just after the first has moved the game on.
    let second: Promise<unknown> | null = null;
    const emit: Emitter = {
      ...silent,
      toGame: (_, event) => {
        if (event !== "live:reveal") return;
        second = redis
          .del(`live:${id}:lock`)
          .then(() => advanceDue(db, redis, silent, new Date(Date.now() + 1000)));
        throw new Error("crashed after the reveal was saved");
      },
    };
    expect(await step(id, emit)).toHaveLength(1);
    await second;
    expect(await score(id, ids.riya!)).toBe(900);
    expect(await score(id, ids.bikash!)).toBe(700);
  });

  it("saves every player's result once when saving is cut short", async () => {
    const game = await lobby({ topicId: ids.modern });
    const id = game.sessionId;
    await playToTheEnd(id, 3);
    // The database goes away after the first player is saved.
    let saves = 0;
    const flaky = new Proxy(db, {
      get(target, key) {
        if (key === "$transaction" && ++saves > 1)
          return () => Promise.reject(new Error("database gone"));
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? (value as () => unknown).bind(target) : value;
      },
    });
    expect(await step(id, silent, flaky)).toHaveLength(1);
    expect(await field(id, "phase")).toBe("finished");
    expect(await db.attempt.count({ where: { liveSessionId: id } })).toBe(1);

    expect(await step(id)).toEqual([]);
    const attempts = await db.attempt.findMany({ where: { liveSessionId: id } });
    expect(attempts.map((a) => a.userId).sort()).toEqual([ids.riya!, ids.bikash!].sort());
    const ranks = await db.liveParticipant.findMany({
      where: { sessionId: id },
      orderBy: { finalRank: "asc" },
    });
    expect(ranks.map((p) => [p.userId, p.correctCount])).toEqual([
      [ids.riya, 3],
      [ids.bikash, 0],
    ]);
    expect(await redis.zscore("live:due", id)).toBeNull(); // all saved: nothing more to do
  });

  it("closes a game that can't go on, without holding up the others", async () => {
    const broken = await lobby({ topicId: ids.modern });
    const fine = await lobby({ topicId: ids.modern });
    for (const g of [broken, fine])
      await startLive(db, redis, silent, { sessionId: g.sessionId, userId: ids.riya! });
    await redis.del(`live:${broken.sessionId}:questions`);
    await step(broken.sessionId);
    await step(fine.sessionId);
    expect(await field(fine.sessionId, "phase")).toBe("question");
    for (let i = 0; i < 5; i++) await step(broken.sessionId);
    expect(await field(broken.sessionId, "phase")).toBe("cancelled");
    expect(await redis.zscore("live:due", broken.sessionId)).toBeNull();
  });

  it("isn't skipped ahead by an answer that lands as the question closes", async () => {
    const game = await lobby({ topicId: ids.modern });
    const id = game.sessionId;
    await startLive(db, redis, silent, { sessionId: id, userId: ids.riya! });
    await step(id);
    await step(id); // time up: reveal
    const endsAt = Number(await field(id, "endsAt"));
    await redis.zadd("live:due", endsAt - 4000, id); // what a late answer does
    await step(id);
    expect(await field(id, "phase")).toBe("reveal");
    expect(Number(await redis.zscore("live:due", id))).toBe(endsAt);
  });
});
