import { randomUUID } from "node:crypto";

import type { Database } from "@examprep/db";

import type { Redis } from "../redis.ts";
import { loadQuestions, type AppQuestion } from "../student/questions.ts";
import { pickForGroup, resolveScope, ScopeError, type ScopeTopic } from "../student/selection.ts";
import { submitAttempt, SubmitError } from "../student/submit.ts";

/**
 * Live quizzes: friends play the same questions at the same time. The server runs the game:
 * state and deadlines live in Redis, so any realtime instance can move a game on (whoever takes
 * its lock), and a restart picks up where it was. Phones only show what the server sends and
 * send their answers; the key is revealed only after everyone's time is up.
 *
 *   lobby ──start──▶ countdown (3 s) ──▶ question (per-question time) ──▶ reveal (5 s) ──┐
 *                                            ▲───────────── next question ◀───────────────┘
 *                                       last reveal ──▶ finished (podium; results saved)
 *
 * A crash can't freeze a game. Its entry in the due queue is only replaced together with the move
 * to the next phase, in one atomic step; until then the same step is simply tried again, by
 * whichever instance gets there first. So everything before the move must be safe to repeat.
 */

/** Pauses between phases (tests shorten them). */
export const timing = { countdownMs: 3_000, revealMs: 5_000 };
/** Answers sent just before the deadline still arrive a little after it. */
export const ANSWER_GRACE_MS = 750;
/** A failed step is tried again after this long (times the number of tries), then given up on. */
export const RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
/** Tries before a game in play is closed (players are waiting), and before results are given up. */
const MAX_TRIES = 6;
const MAX_SAVE_TRIES = 200;
/** A crashed instance's lock on a game goes by itself after this long. */
const LOCK_MS = 15_000;
/** A game needs at least this many questions. */
const MIN_QUESTIONS = 3;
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
  about: LiveAbout | null;
}

interface Names {
  nameEn: string;
  nameAs: string | null;
}

/** What a game is about, for the lobby: everyone sees which exam and topic they will play. */
export interface LiveAbout {
  exam: Names | null;
  /** The subject or topic the host chose; null for the whole exam. */
  focus: Names | null;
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
    about: raw.about ? (JSON.parse(raw.about) as LiveAbout) : null,
  };
}

const strings = (patch: object) =>
  Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, String(value)]));

/**
 * Moves a game to its next phase: state, next deadline and points together, and only if the game
 * is still in the phase (and question) the caller worked from. So a step that runs twice, or on
 * two instances at once, counts once.
 */
const MOVE_SCRIPT = `
if redis.call('HGET', KEYS[1], 'phase') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'index') ~= ARGV[2] then
  return 0
end
local move = cjson.decode(ARGV[4])
for field, value in pairs(move.state) do redis.call('HSET', KEYS[1], field, value) end
redis.call('HDEL', KEYS[1], 'tries')
redis.call('ZADD', KEYS[2], move.due, ARGV[3])
for user, points in pairs(move.points) do redis.call('ZINCRBY', KEYS[3], points, user) end
for _, user in ipairs(move.correct) do redis.call('HINCRBY', KEYS[4], user, 1) end
return 1`;

async function move(
  redis: Redis,
  id: string,
  from: State,
  to: Partial<State>,
  due: number,
  results: { points?: Record<string, string>; correct?: string[] } = {},
): Promise<boolean> {
  const done = await redis.eval(
    MOVE_SCRIPT,
    4,
    k.state(id),
    k.due,
    k.scores(id),
    k.correct(id),
    from.phase,
    String(from.index),
    id,
    JSON.stringify({
      state: strings(to),
      due: String(due),
      points: results.points ?? {},
      correct: results.correct ?? [],
    }),
  );
  return Number(done) === 1;
}

/** Runs `work` holding the game's lock; false when someone else has it. */
async function withLock(redis: Redis, id: string, work: () => Promise<void>): Promise<boolean> {
  const token = randomUUID();
  if (!(await redis.set(k.lock(id), token, "PX", LOCK_MS, "NX"))) return false;
  try {
    await work();
  } finally {
    // Only our own lock: if ours ran out, another instance may hold it now.
    await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
      1,
      k.lock(id),
      token,
    );
  }
  return true;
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

interface GameScope {
  examPaperId?: string;
  subjectId?: string;
  topicId?: string;
}

/** What the game draws from. A topic of the paper's syllabus keeps the syllabus's ceiling. */
async function gameScope(db: Database, input: GameScope): Promise<ScopeTopic[]> {
  if (input.examPaperId && input.topicId) {
    const paper = await resolveScope(db, {
      examPaperId: input.examPaperId,
      subjectId: input.subjectId,
    });
    const topic = paper.find((t) => t.topicId === input.topicId);
    if (topic) return [topic];
  }
  return resolveScope(db, input);
}

async function describeGame(db: Database, input: GameScope): Promise<LiveAbout> {
  const names = { nameEn: true, nameAs: true } as const;
  const [paper, subject, topic] = await Promise.all([
    input.examPaperId
      ? db.examPaper.findUnique({
          where: { id: input.examPaperId },
          select: {
            ...names,
            code: true,
            exam: {
              select: {
                ...names,
                shortNameEn: true,
                shortNameAs: true,
                _count: { select: { papers: { where: { isActive: true } } } },
              },
            },
          },
        })
      : null,
    input.subjectId
      ? db.subject.findUnique({ where: { id: input.subjectId }, select: names })
      : null,
    input.topicId ? db.topic.findUnique({ where: { id: input.topicId }, select: names }) : null,
  ]);
  let exam: Names | null = null;
  if (paper) {
    // As the app names papers: the exam, plus the paper when the exam has several.
    const several = paper.code !== "WRITTEN" && paper.exam._count.papers > 1;
    const en = paper.exam.shortNameEn ?? paper.exam.nameEn;
    const as = paper.exam.shortNameAs ?? paper.exam.nameAs ?? en;
    exam = {
      nameEn: several ? `${en} · ${paper.nameEn}` : en,
      nameAs: several ? `${as} · ${paper.nameAs ?? paper.nameEn}` : as,
    };
  }
  return { exam, focus: topic ?? subject };
}

/**
 * Opens a lobby. The questions are picked when the host starts, once it's known who plays; here
 * we only make sure there are enough.
 */
export async function createLive(
  db: Database,
  redis: Redis,
  input: GameScope & { hostId: string; questionCount: number; perQuestionSec: number },
  now = new Date(),
) {
  let scope;
  try {
    scope = await gameScope(db, input);
  } catch (error) {
    if (error instanceof ScopeError) throw new LiveError("INVALID_SCOPE", error.message);
    throw error;
  }
  const [available, about] = await Promise.all([
    pickForGroup(db, { userIds: [input.hostId], scope, count: input.questionCount }),
    describeGame(db, input),
  ]);
  const questionCount = available.length;
  if (questionCount < MIN_QUESTIONS)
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
            questionCount,
            perQuestionSec: input.perQuestionSec,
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
      const endsAt = now.getTime() + LOBBY_TTL_MS;
      await redis
        .multi()
        .hset(
          k.state(session.id),
          strings({
            phase: "lobby",
            hostId: input.hostId,
            quizId: session.quizId,
            index: -1,
            total: questionCount,
            perQuestionMs: input.perQuestionSec * 1000,
            endsAt,
            about: JSON.stringify(about),
          }),
        )
        .zadd(k.due, endsAt, session.id)
        .exec();
      return { sessionId: session.id, joinCode: code, questionCount };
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
  const state = await readState(redis, id);
  if (!state) throw new LiveError("NOT_FOUND", "game not found");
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
    perQuestionSec: state.perQuestionMs / 1000,
    about: state.about,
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
  const { sessionId } = input;
  // Locked, so two taps (or a lobby closing right now) can't both act on the game.
  const ours = await withLock(redis, sessionId, async () => {
    const state = await readState(redis, sessionId);
    if (!state) throw new LiveError("NOT_FOUND", "game not found");
    if (state.hostId !== input.userId) throw new LiveError("NOT_HOST", "only the host can start");
    if (state.phase !== "lobby")
      throw new LiveError("NOT_IN_LOBBY", "the game has already started");
    const players = await redis.hkeys(k.players(sessionId));
    if (players.length === 0) throw new LiveError("NO_PLAYERS", "nobody has joined yet");

    const ids = await gameQuestions(db, state, players);
    const questions = await loadQuestions(db, ids, state.hostId);
    await redis.set(k.questions(sessionId), JSON.stringify(questions));
    await db.liveSession.update({
      where: { id: sessionId },
      data: { status: "RUNNING", startedAt: now },
    });
    const total = questions.length;
    const endsAt = now.getTime() + timing.countdownMs;
    if (!(await move(redis, sessionId, state, { phase: "countdown", total, endsAt }, endsAt)))
      throw new LiveError("NOT_IN_LOBBY", "the game has already started");
    emit.toGame(sessionId, "live:countdown", { endsAt, serverTime: now.getTime(), total });
  });
  if (!ours) throw new LiveError("NOT_IN_LOBBY", "the game is already starting");
}

/** The game's questions, picked for these players; the saved ones if it was picked before. */
async function gameQuestions(db: Database, state: State, players: string[]): Promise<string[]> {
  const quiz = await db.quiz.findUniqueOrThrow({
    where: { id: state.quizId },
    select: {
      examPaperId: true,
      subjectId: true,
      topicId: true,
      questions: { orderBy: { position: "asc" }, select: { questionId: true } },
    },
  });
  // A start that was cut short, or a lobby opened before questions were picked at the start.
  if (quiz.questions.length > 0) return quiz.questions.map((q) => q.questionId);
  let ids: string[] = [];
  try {
    const scope = await gameScope(db, {
      examPaperId: quiz.examPaperId ?? undefined,
      subjectId: quiz.subjectId ?? undefined,
      topicId: quiz.topicId ?? undefined,
    });
    ids = await pickForGroup(db, { userIds: players, scope, count: state.total });
  } catch (error) {
    if (!(error instanceof ScopeError)) throw error; // the syllabus was withdrawn: none left
  }
  if (ids.length < MIN_QUESTIONS)
    throw new LiveError("TOO_FEW_QUESTIONS", "not enough questions for a live quiz here yet");
  await db.$transaction([
    db.quizQuestion.createMany({
      data: ids.map((questionId, position) => ({ quizId: state.quizId, questionId, position })),
    }),
    db.quiz.update({ where: { id: state.quizId }, data: { questionCount: ids.length } }),
  ]);
  return ids;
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

/**
 * Moves every game whose phase has ended. Safe to call from any number of instances. A step that
 * fails leaves its game in the queue for another try, and never holds up the other games.
 */
export async function advanceDue(
  db: Database,
  redis: Redis,
  emit: Emitter,
  now = new Date(),
  onError: (error: unknown, sessionId: string) => void = () => undefined,
) {
  const due = await redis.zrangebyscore(k.due, 0, now.getTime(), "LIMIT", 0, 50);
  let moved = 0;
  for (const id of due) {
    try {
      const ours = await withLock(redis, id, async () => {
        try {
          await advance(db, redis, emit, id, now);
        } catch (error) {
          onError(error, id);
          await retryLater(db, redis, emit, id, now);
        }
      });
      if (ours) moved += 1;
    } catch (error) {
      onError(error, id); // Redis itself failed: the game is still in the queue
    }
  }
  return moved;
}

/** Puts a failed step off a little; a game that keeps failing is closed rather than stuck. */
async function retryLater(db: Database, redis: Redis, emit: Emitter, id: string, now: Date) {
  const tries = await redis.hincrby(k.state(id), "tries", 1);
  const wait = Math.min(tries * RETRY_MS, MAX_RETRY_MS);
  await redis.zadd(k.due, now.getTime() + wait, id);
  const state = await readState(redis, id);
  if (!state) return void (await redis.zrem(k.due, id));
  if (state.phase === "finished") {
    // Nobody is waiting any more, so results can sit out a long database outage.
    if (tries >= MAX_SAVE_TRIES) await expireGame(redis, id, state.total);
  } else if (tries >= MAX_TRIES) {
    await cancel(db, redis, emit, id, state, now);
  }
}

async function cancel(
  db: Database,
  redis: Redis,
  emit: Emitter,
  id: string,
  state: State,
  now: Date,
) {
  await redis.hset(k.state(id), "phase", "cancelled");
  emit.toGame(id, "live:cancelled", {});
  await db.liveSession.updateMany({ where: { id }, data: { status: "CANCELLED", endedAt: now } });
  await expireGame(redis, id, state.total);
}

async function advance(db: Database, redis: Redis, emit: Emitter, id: string, now: Date) {
  const state = await readState(redis, id);
  if (!state) return void (await redis.zrem(k.due, id));
  const t = now.getTime();
  switch (state.phase) {
    case "lobby":
    case "countdown":
    case "reveal":
      // Too early (a late answer pulled the deadline forward): wait for the phase to end.
      if (t < state.endsAt) return void (await redis.zadd(k.due, state.endsAt, id));
      if (state.phase === "lobby") return cancel(db, redis, emit, id, state, now);
      if (state.index + 1 < state.total)
        return openQuestion(redis, emit, id, state, state.index + 1, t);
      return finish(db, redis, emit, id, state, now);
    case "question": {
      const closesAt = state.endsAt + ANSWER_GRACE_MS;
      if (t < closesAt) {
        const [answered, players] = await Promise.all([
          redis.hlen(k.answers(id, state.index)),
          redis.hlen(k.players(id)),
        ]);
        if (answered < players) return void (await redis.zadd(k.due, closesAt, id));
      }
      return reveal(redis, emit, id, state, t);
    }
    case "finished":
      return saveResults(db, redis, emit, id, state, now);
    case "cancelled":
      return cancel(db, redis, emit, id, state, now);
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
  const question = hideKey(all[index]!);
  const endsAt = t + state.perQuestionMs;
  const to = { phase: "question", index, endsAt } as const;
  if (!(await move(redis, id, state, to, endsAt + ANSWER_GRACE_MS))) return;
  emit.toGame(id, "live:question", {
    index,
    total: state.total,
    endsAt,
    serverTime: t,
    question,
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
  }
  const right = [...results].filter(([, r]) => r.correct);
  const endsAt = t + timing.revealMs;
  // Points and the move to the next phase go in together, so they can never be added twice.
  const moved = await move(redis, id, state, { phase: "reveal", endsAt }, endsAt, {
    points: Object.fromEntries(right.map(([userId, r]) => [userId, String(r.points)])),
    correct: right.map(([userId]) => userId),
  });
  if (!moved) return;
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

/** The end: the podium first, then the results. */
async function finish(
  db: Database,
  redis: Redis,
  emit: Emitter,
  id: string,
  state: State,
  now: Date,
) {
  // Stays in the due queue until everything is saved (see saveResults).
  if (!(await move(redis, id, state, { phase: "finished" }, now.getTime()))) return;
  await saveResults(db, redis, emit, id, state, now);
}

/**
 * Saves the game: final ranks, and each player's answers as a practice attempt (learning, streak,
 * leaderboard points). Runs again from the top if it was cut short; what was saved stays as it
 * is, as each player has one attempt per game.
 */
async function saveResults(
  db: Database,
  redis: Redis,
  emit: Emitter,
  id: string,
  state: State,
  now: Date,
) {
  const players = await playerList(redis, id);
  const correct = await redis.hgetall(k.correct(id));
  emit.toGame(id, "live:podium", {
    ranks: players.slice(0, 10).map((p, i) => ({ rank: i + 1, name: p.name, score: p.score })),
    count: players.length,
  });
  for (const [i, p] of players.entries())
    emit.toPlayer(id, p.userId, "live:final", {
      rank: i + 1,
      score: p.score,
      correct: Number(correct[p.userId] ?? 0),
      total: state.total,
    });

  const all = JSON.parse((await redis.get(k.questions(id))) ?? "[]") as AppQuestion[];
  const answersByIndex = await Promise.all(all.map((_, i) => redis.hgetall(k.answers(id, i))));
  await db.liveSession.updateMany({
    where: { id, endedAt: null },
    data: { status: "FINISHED", endedAt: now },
  });
  const session = await db.liveSession.findUnique({
    where: { id },
    select: {
      startedAt: true,
      quiz: { select: { examPaperId: true, subjectId: true, topicId: true } },
    },
  });
  // The host deleted their account: the game went with it.
  if (!session) return expireGame(redis, id, state.total);

  let failed: unknown = null;
  for (const [i, p] of players.entries()) {
    const { count } = await db.liveParticipant.updateMany({
      where: { sessionId: id, userId: p.userId },
      data: { score: p.score, correctCount: Number(correct[p.userId] ?? 0), finalRank: i + 1 },
    });
    if (count === 0) continue; // deleted their account during the game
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
    try {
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
    } catch (error) {
      // One player's trouble must not cost the others their results. Trying again can't help
      // when the answers themselves are refused (a question deleted since).
      if (!(error instanceof SubmitError)) failed = error;
    }
  }
  if (failed) throw failed;
  await expireGame(redis, id, state.total);
}

/** The game is over: nothing more is due. It stays in Redis an hour (late reconnects), then goes. */
async function expireGame(redis: Redis, id: string, total: number) {
  const keys = [k.state(id), k.players(id), k.scores(id), k.correct(id), k.questions(id)];
  for (let i = 0; i < total; i++) keys.push(k.answers(id, i));
  const pipeline = redis.multi().zrem(k.due, id);
  for (const key of keys) pipeline.expire(key, KEEP_FINISHED_S);
  await pipeline.exec();
}
