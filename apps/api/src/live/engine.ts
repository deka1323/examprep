import type { Database } from "@examprep/db";

import type { Redis } from "../redis.ts";
import { loadQuestions, type AppQuestion } from "../student/questions.ts";
import { levelsFor, pickQuestions, resolveScope, ScopeError } from "../student/selection.ts";
import { submitAttempt } from "../student/submit.ts";

/**
 * Live quizzes: friends play the same questions at the same time. The server runs the game:
 * state and deadlines live in Redis, so any realtime instance can move a game on (whoever takes
 * its lock), and a restart picks up where it was. Phones only show what the server sends and
 * send their answers; the key is revealed only after everyone's time is up.
 *
 *   lobby ──start──▶ countdown (3 s) ──▶ question (per-question time) ──▶ reveal (5 s) ──┐
 *                                            ▲───────────── next question ◀───────────────┘
 *                                       last reveal ──▶ finished (podium; results saved)
 */

/** Pauses between phases (tests shorten them). */
export const timing = { countdownMs: 3_000, revealMs: 5_000 };
/** Answers sent just before the deadline still arrive a little after it. */
export const ANSWER_GRACE_MS = 750;
/** An unstarted lobby closes itself. */
export const LOBBY_TTL_MS = 30 * 60_000;
const KEEP_FINISHED_S = 60 * 60;
const BASE_POINTS = 500;
const SPEED_POINTS = 500;

export type Phase = "lobby" | "countdown" | "question" | "reveal" | "finished" | "cancelled";

export interface Emitter {
  /** Everyone in the game. */
  toGame(sessionId: string, event: string, payload: unknown): void;
  /** One player (all their devices). */
  toPlayer(sessionId: string, userId: string, event: string, payload: unknown): void;
}

export class LiveError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "QUIZ_LIMIT"
      | "FINISHED"
      | "FULL"
      | "NOT_HOST"
      | "NOT_IN_LOBBY"
      | "NO_PLAYERS"
      | "TOO_FEW_QUESTIONS"
      | "INVALID_SCOPE",
    message: string,
  ) {
    super(message);
  }
}

const k = {
  state: (id: string) => `live:${id}:state`,
  players: (id: string) => `live:${id}:players`,
  scores: (id: string) => `live:${id}:scores`,
  correct: (id: string) => `live:${id}:correct`,
  questions: (id: string) => `live:${id}:questions`,
  answers: (id: string, index: number) => `live:${id}:answers:${index}`,
  lock: (id: string) => `live:${id}:lock`,
  due: "live:due",
};

interface State {
  phase: Phase;
  hostId: string;
  quizId: string;
  index: number;
  total: number;
  perQuestionMs: number;
  /** When the current phase ends (ms since epoch). */
  endsAt: number;
}

async function readState(redis: Redis, id: string): Promise<State | null> {
  const raw = await redis.hgetall(k.state(id));
  if (!raw.phase) return null;
  return {
    phase: raw.phase as Phase,
    hostId: raw.hostId!,
    quizId: raw.quizId!,
    index: Number(raw.index),
    total: Number(raw.total),
    perQuestionMs: Number(raw.perQuestionMs),
    endsAt: Number(raw.endsAt),
  };
}

async function writeState(redis: Redis, id: string, patch: Partial<State>) {
  await redis.hset(
    k.state(id),
    Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, String(value)])),
  );
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
function joinCode() {
  return Array.from(
    { length: 6 },
    () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
  ).join("");
}

/** A question as players see it during the game: no key, no explanation. */
function hideKey(q: AppQuestion) {
  return {
    ...q,
    correctOption: null,
    translations: Object.fromEntries(
      Object.entries(q.translations).map(([lang, t]) => [
        lang,
        { ...t, explanation: null, optionRationales: null },
      ]),
    ),
  };
}

// ---- Creating and joining -----------------------------------------------------------------------

export async function createLive(
  db: Database,
  redis: Redis,
  input: {
    hostId: string;
    examPaperId?: string;
    subjectId?: string;
    topicId?: string;
    questionCount: number;
    perQuestionSec: number;
  },
  now = new Date(),
) {
  let scope;
  try {
    scope = await resolveScope(db, input);
  } catch (error) {
    if (error instanceof ScopeError) throw new LiveError("INVALID_SCOPE", error.message);
    throw error;
  }
  const levels = await levelsFor(db, "MIXED", input.hostId, scope);
  const picked = await pickQuestions(db, {
    userId: input.hostId,
    scope,
    levels,
    count: input.questionCount,
  });
  if (picked.ids.length < 3)
    throw new LiveError("TOO_FEW_QUESTIONS", "not enough questions for a live quiz here yet");

  for (let tries = 0; ; tries++) {
    const code = joinCode();
    try {
      const session = await db.$transaction(async (tx) => {
        const quiz = await tx.quiz.create({
          data: {
            kind: "LIVE",
            status: "PUBLISHED",
            createdById: input.hostId,
            examPaperId: input.examPaperId ?? null,
            subjectId: input.subjectId ?? null,
            topicId: input.topicId ?? null,
            questionCount: picked.ids.length,
            perQuestionSec: input.perQuestionSec,
            questions: {
              create: picked.ids.map((questionId, position) => ({ questionId, position })),
            },
          },
        });
        return tx.liveSession.create({
          data: {
            quizId: quiz.id,
            hostId: input.hostId,
            joinCode: code,
            perQuestionSec: input.perQuestionSec,
          },
        });
      });
      await writeState(redis, session.id, {
        phase: "lobby",
        hostId: input.hostId,
        quizId: session.quizId,
        index: -1,
        total: picked.ids.length,
        perQuestionMs: input.perQuestionSec * 1000,
        endsAt: now.getTime() + LOBBY_TTL_MS,
      });
      await redis.zadd(k.due, now.getTime() + LOBBY_TTL_MS, session.id);
      return { sessionId: session.id, joinCode: code, questionCount: picked.ids.length };
    } catch (error) {
      if (tries < 5 && (error as { code?: string }).code === "P2002") continue; // code taken
      throw error;
    }
  }
}

/** Finds a game by its code (case-insensitive), for the join screen. */
export async function findByCode(db: Database, code: string) {
  return db.liveSession.findUnique({
    where: { joinCode: code.trim().toUpperCase() },
    include: {
      host: { select: { profile: { select: { displayName: true } } } },
      _count: { select: { participants: true } },
    },
  });
}

async function playerList(redis: Redis, id: string) {
  const [players, scores] = await Promise.all([
    redis.hgetall(k.players(id)),
    redis.zrevrange(k.scores(id), 0, -1, "WITHSCORES"),
  ]);
  const list: Array<{ userId: string; name: string; score: number }> = [];
  for (let i = 0; i < scores.length; i += 2) {
    const userId = scores[i]!;
    list.push({ userId, name: players[userId] ?? "Aspirant", score: Number(scores[i + 1]) });
  }
  return list;
}

/** Joins (or rejoins) a game; returns everything the player's screen needs right now. */
export async function joinLive(
  db: Database,
  redis: Redis,
  emit: Emitter,
  input: {
    code: string;
    userId: string;
    /** May this student join one more quiz? Asked only for a first join of someone else's game. */
    mayJoin?: () => Promise<boolean>;
  },
  now = new Date(),
) {
  const session = await findByCode(db, input.code);
  if (!session) throw new LiveError("NOT_FOUND", "no game with that code");
  const state = await readState(redis, session.id);
  if (!state || state.phase === "finished" || state.phase === "cancelled")
    throw new LiveError("FINISHED", "this game has ended");
  const already = await redis.hexists(k.players(session.id), input.userId);
  if (
    !already &&
    input.mayJoin &&
    session.hostId !== input.userId &&
    !session.isPublicEvent &&
    !(await input.mayJoin())
  )
    throw new LiveError("QUIZ_LIMIT", "this week's quizzes are used up");
  if (!already) {
    if ((await redis.hlen(k.players(session.id))) >= session.maxPlayers)
      throw new LiveError("FULL", "this game is full");
    const profile = await db.studentProfile.findUnique({
      where: { userId: input.userId },
      select: { displayName: true },
    });
    await redis.hset(k.players(session.id), input.userId, profile?.displayName ?? "Aspirant");
    await redis.zadd(k.scores(session.id), "NX", 0, input.userId);
    await db.liveParticipant.upsert({
      where: { sessionId_userId: { sessionId: session.id, userId: input.userId } },
      create: { sessionId: session.id, userId: input.userId },
      update: { leftAt: null },
    });
    const players = await playerList(redis, session.id);
    emit.toGame(session.id, "live:players", {
      players: players.map(({ userId, name }) => ({ userId, name })),
      count: players.length,
    });
  }
  return snapshot(redis, session.id, input.userId, now);
}

/** The whole current picture for one player (on joining or reconnecting). */
export async function snapshot(redis: Redis, id: string, userId: string, now = new Date()) {
  const state = (await readState(redis, id))!;
  const players = await playerList(redis, id);
  const me = players.findIndex((p) => p.userId === userId);
  let question = null;
  let answered = false;
  if (state.phase === "question") {
    const all = JSON.parse((await redis.get(k.questions(id))) ?? "[]") as AppQuestion[];
    question = all[state.index] ? hideKey(all[state.index]!) : null;
    answered = await redis.hexists(k.answers(id, state.index), userId).then(Boolean);
  }
  return {
    sessionId: id,
    phase: state.phase,
    isHost: state.hostId === userId,
    index: state.index,
    total: state.total,
    endsAt: state.endsAt,
    serverTime: now.getTime(),
    question,
    answered,
    players: players.map(({ userId: u, name }) => ({ userId: u, name })),
    me: me >= 0 ? { rank: me + 1, score: players[me]!.score } : null,
    leaders: players.slice(0, 5).map(({ name, score }) => ({ name, score })),
  };
}

// ---- Playing -------------------------------------------------------------------------------------

export async function startLive(
  db: Database,
  redis: Redis,
  emit: Emitter,
  input: { sessionId: string; userId: string },
  now = new Date(),
) {
  const state = await readState(redis, input.sessionId);
  if (!state) throw new LiveError("NOT_FOUND", "game not found");
  if (state.hostId !== input.userId) throw new LiveError("NOT_HOST", "only the host can start");
  if (state.phase !== "lobby") throw new LiveError("NOT_IN_LOBBY", "the game has already started");
  if ((await redis.hlen(k.players(input.sessionId))) === 0)
    throw new LiveError("NO_PLAYERS", "nobody has joined yet");
  const order = await db.quizQuestion.findMany({
    where: { quizId: state.quizId },
    orderBy: { position: "asc" },
    select: { questionId: true },
  });
  const questions = await loadQuestions(
    db,
    order.map((q) => q.questionId),
    state.hostId,
  );
  await redis.set(k.questions(input.sessionId), JSON.stringify(questions));
  const endsAt = now.getTime() + timing.countdownMs;
  await writeState(redis, input.sessionId, { phase: "countdown", endsAt });
  await redis.zadd(k.due, endsAt, input.sessionId);
  await db.liveSession.update({
    where: { id: input.sessionId },
    data: { status: "RUNNING", startedAt: now },
  });
  emit.toGame(input.sessionId, "live:countdown", {
    endsAt,
    serverTime: now.getTime(),
    total: state.total,
  });
}

/** One answer per player per question, only while the question is open. */
export async function answerLive(
  redis: Redis,
  emit: Emitter,
  input: { sessionId: string; userId: string; index: number; option: number },
  now = new Date(),
) {
  const state = await readState(redis, input.sessionId);
  if (!state || state.phase !== "question" || state.index !== input.index)
    return { accepted: false };
  if (now.getTime() > state.endsAt + ANSWER_GRACE_MS) return { accepted: false };
  if (!(await redis.hexists(k.players(input.sessionId), input.userId))) return { accepted: false };
  const remaining = Math.max(0, state.endsAt - now.getTime());
  const fresh = await redis.hsetnx(
    k.answers(input.sessionId, input.index),
    input.userId,
    JSON.stringify({ option: input.option, remaining, at: now.getTime() }),
  );
  if (!fresh) return { accepted: false };
  const [answered, players] = await Promise.all([
    redis.hlen(k.answers(input.sessionId, input.index)),
    redis.hlen(k.players(input.sessionId)),
  ]);
  emit.toGame(input.sessionId, "live:progress", { index: input.index, answered, players });
  // Everyone has answered: no need to wait out the clock.
  if (answered >= players) await redis.zadd(k.due, now.getTime(), input.sessionId);
  return { accepted: true };
}

/** Moves every game whose phase has ended. Safe to call from any number of instances. */
export async function advanceDue(db: Database, redis: Redis, emit: Emitter, now = new Date()) {
  const due = await redis.zrangebyscore(k.due, 0, now.getTime(), "LIMIT", 0, 50);
  let moved = 0;
  for (const id of due) {
    const locked = await redis.set(k.lock(id), "1", "PX", 15_000, "NX");
    if (!locked) continue;
    try {
      await redis.zrem(k.due, id);
      await advance(db, redis, emit, id, now);
      moved += 1;
    } finally {
      await redis.del(k.lock(id));
    }
  }
  return moved;
}

async function advance(db: Database, redis: Redis, emit: Emitter, id: string, now: Date) {
  const state = await readState(redis, id);
  if (!state) return;
  const t = now.getTime();
  switch (state.phase) {
    case "lobby": {
      if (t < state.endsAt) return redis.zadd(k.due, state.endsAt, id).then(() => undefined);
      await writeState(redis, id, { phase: "cancelled" });
      await db.liveSession.update({ where: { id }, data: { status: "CANCELLED", endedAt: now } });
      emit.toGame(id, "live:cancelled", {});
      await expireGame(redis, id, state.total);
      return;
    }
    case "countdown":
      return openQuestion(redis, emit, id, state, 0, t);
    case "reveal":
      if (state.index + 1 < state.total)
        return openQuestion(redis, emit, id, state, state.index + 1, t);
      return finish(db, redis, emit, id, state, now);
    case "question":
      return reveal(redis, emit, id, state, t);
    default:
      return;
  }
}

async function openQuestion(
  redis: Redis,
  emit: Emitter,
  id: string,
  state: State,
  index: number,
  t: number,
) {
  const all = JSON.parse((await redis.get(k.questions(id))) ?? "[]") as AppQuestion[];
  const endsAt = t + state.perQuestionMs;
  await writeState(redis, id, { phase: "question", index, endsAt });
  await redis.zadd(k.due, endsAt + ANSWER_GRACE_MS, id);
  emit.toGame(id, "live:question", {
    index,
    total: state.total,
    endsAt,
    serverTime: t,
    question: hideKey(all[index]!),
  });
}

async function reveal(redis: Redis, emit: Emitter, id: string, state: State, t: number) {
  const all = JSON.parse((await redis.get(k.questions(id))) ?? "[]") as AppQuestion[];
  const question = all[state.index]!;
  const answers = await redis.hgetall(k.answers(id, state.index));
  const optionCounts = Array.from({ length: question.optionCount }, () => 0);
  const results = new Map<string, { correct: boolean; points: number }>();
  for (const [userId, raw] of Object.entries(answers)) {
    const answer = JSON.parse(raw) as { option: number; remaining: number };
    if (answer.option >= 0 && answer.option < optionCounts.length)
      optionCounts[answer.option]! += 1;
    const correct = answer.option === question.correctOption;
    // Right answers score 500, plus up to 500 more for answering fast.
    const points = correct
      ? BASE_POINTS + Math.round((SPEED_POINTS * answer.remaining) / state.perQuestionMs)
      : 0;
    results.set(userId, { correct, points });
    if (points) await redis.zincrby(k.scores(id), points, userId);
    if (correct) await redis.hincrby(k.correct(id), userId, 1);
  }
  const endsAt = t + timing.revealMs;
  await writeState(redis, id, { phase: "reveal", endsAt });
  await redis.zadd(k.due, endsAt, id);
  const players = await playerList(redis, id);
  emit.toGame(id, "live:reveal", {
    index: state.index,
    correctOption: question.correctOption,
    explanation: Object.fromEntries(
      Object.entries(question.translations).map(([lang, tr]) => [lang, tr?.explanation ?? null]),
    ),
    optionCounts,
    leaders: players.slice(0, 5).map(({ name, score }) => ({ name, score })),
    endsAt,
    serverTime: t,
    last: state.index + 1 >= state.total,
  });
  players.forEach((p, i) => {
    const mine = results.get(p.userId);
    emit.toPlayer(id, p.userId, "live:you", {
      index: state.index,
      answered: Boolean(mine),
      correct: mine?.correct ?? false,
      points: mine?.points ?? 0,
      score: p.score,
      rank: i + 1,
    });
  });
}

/** Saves the game: final ranks, and each player's answers as a practice attempt (learning, streak, leaderboard points). */
async function finish(
  db: Database,
  redis: Redis,
  emit: Emitter,
  id: string,
  state: State,
  now: Date,
) {
  await writeState(redis, id, { phase: "finished" });
  const players = await playerList(redis, id);
  const correct = await redis.hgetall(k.correct(id));
  const all = JSON.parse((await redis.get(k.questions(id))) ?? "[]") as AppQuestion[];
  const answersByIndex = await Promise.all(all.map((_, i) => redis.hgetall(k.answers(id, i))));
  const session = await db.liveSession.update({
    where: { id },
    data: { status: "FINISHED", endedAt: now },
    select: {
      startedAt: true,
      quiz: { select: { examPaperId: true, subjectId: true, topicId: true } },
    },
  });
  emit.toGame(id, "live:podium", {
    ranks: players.slice(0, 10).map((p, i) => ({ rank: i + 1, name: p.name, score: p.score })),
    count: players.length,
  });
  for (const [i, p] of players.entries()) {
    emit.toPlayer(id, p.userId, "live:final", {
      rank: i + 1,
      score: p.score,
      correct: Number(correct[p.userId] ?? 0),
      total: state.total,
    });
    await db.liveParticipant.update({
      where: { sessionId_userId: { sessionId: id, userId: p.userId } },
      data: { score: p.score, correctCount: Number(correct[p.userId] ?? 0), finalRank: i + 1 },
    });
    const mine = all.flatMap((q, index) => {
      const raw = answersByIndex[index]?.[p.userId];
      const answer = raw
        ? (JSON.parse(raw) as { option: number; remaining: number; at: number })
        : null;
      return [
        {
          questionId: q.id,
          position: index,
          selectedOption: answer ? answer.option : null,
          guessed: false,
          timeMs: answer
            ? Math.max(0, state.perQuestionMs - answer.remaining)
            : state.perQuestionMs,
          changedCount: 0,
          answeredAt: new Date(answer?.at ?? now.getTime()).toISOString(),
        },
      ];
    });
    if (mine.every((a) => a.selectedOption === null)) continue; // joined but never played
    await submitAttempt(
      db,
      p.userId,
      {
        clientAttemptId: `live-${id}`,
        kind: "QUIZ",
        quizId: state.quizId,
        examPaperId: session.quiz.examPaperId,
        subjectId: session.quiz.subjectId,
        topicId: session.quiz.topicId,
        mode: "MIXED",
        language: "AS",
        source: "ONLINE",
        startedAt: (session.startedAt ?? now).toISOString(),
        durationMs: now.getTime() - (session.startedAt ?? now).getTime(),
        answers: mine,
      },
      now,
      { liveSessionId: id },
    );
  }
  await expireGame(redis, id, state.total);
}

/** Finished games stay in Redis an hour (late reconnects see the podium), then go. */
async function expireGame(redis: Redis, id: string, total: number) {
  const keys = [k.state(id), k.players(id), k.scores(id), k.correct(id), k.questions(id)];
  for (let i = 0; i < total; i++) keys.push(k.answers(id, i));
  const pipeline = redis.multi();
  for (const key of keys) pipeline.expire(key, KEEP_FINISHED_S);
  await pipeline.exec();
}
