import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { currentMastery, topicState, type Level } from "./learning.ts";
import { allowance } from "./practice.ts";
import { loadQuestions, type AppQuestion } from "./questions.ts";
import { pickQuestions, resolveScope, ScopeError, type ScopeTopic } from "./selection.ts";

const LEVELS = ["EASY", "MEDIUM", "HARD"] as const;
const ORDER: Record<Level, number> = { EASY: 0, MEDIUM: 1, HARD: 2 };

export const feedBody = z
  .object({
    /** Exam papers to draw from; default: the student's target exams. */
    paperIds: z.array(z.uuid()).min(1).max(5).optional(),
    subjectId: z.uuid().optional(),
    topicIds: z.array(z.uuid()).min(1).max(20).optional(),
    levels: z.array(z.enum(LEVELS)).min(1).max(3).optional(),
    show: z.enum(["MIXED", "NEW", "MISTAKES", "PYQ", "SAVED"]).default("MIXED"),
    /** Questions already on the phone's feed (answered or scrolled past). */
    exclude: z.array(z.uuid()).max(500).default([]),
    count: z.number().int().min(5).max(30).default(15),
  })
  .strict();

export type FeedInput = z.infer<typeof feedBody>;
export type FeedReason = "NEW" | "REVISION" | "MISTAKE" | "WEAK" | "PYQ" | "SAVED";

export interface FeedItem {
  question: AppQuestion;
  /** Which of the requested papers this question counts for. */
  paperIds: string[];
  reason: FeedReason;
  /** Share answering correctly, once enough students have answered it. */
  correctPct: number | null;
}

export class FeedError extends Error {
  constructor(
    readonly code: "NO_EXAMS" | "INVALID_SCOPE",
    message: string,
  ) {
    super(message);
  }
}

/** Does a question's primary topic (by path) fall inside a scope topic? */
export function inScope(path: string, scope: ScopeTopic[]): boolean {
  return scope.some(
    (s) => path === s.path || (s.includeDescendants && path.startsWith(`${s.path}/`)),
  );
}

/**
 * Orders feed items so one topic never fills the screen: at most two in a row from the same
 * topic while anything else is left. Otherwise keeps the given order.
 */
export function interleave<T>(items: T[], topicOf: (item: T) => string | null): T[] {
  const rest = [...items];
  const out: T[] = [];
  while (rest.length) {
    const last = out.slice(-2).map(topicOf);
    const repeating = last.length === 2 && last[0] !== null && last[0] === last[1];
    const index = repeating ? rest.findIndex((item) => topicOf(item) !== last[0]) : 0;
    out.push(...rest.splice(index < 0 ? 0 : index, 1));
  }
  return out;
}

/** How much a paper counts in a mixed feed: the main exam, and exams that are close. */
export function paperFactor(input: { isPrimary: boolean; daysLeft: number | null }): number {
  let factor = input.isPrimary ? 1.5 : 1;
  if (input.daysLeft !== null && input.daysLeft >= 0) {
    if (input.daysLeft <= 60) factor *= 1.5;
    else if (input.daysLeft <= 120) factor *= 1.2;
  }
  return factor;
}

/** One union scope from several papers' scopes, weights scaled by each paper's factor. */
export function mergeScopes(parts: Array<{ scope: ScopeTopic[]; factor: number }>): ScopeTopic[] {
  const merged = new Map<string, ScopeTopic>();
  for (const { scope, factor } of parts) {
    for (const topic of scope) {
      const seen = merged.get(topic.topicId);
      if (!seen) {
        merged.set(topic.topicId, { ...topic, weight: topic.weight * factor });
        continue;
      }
      seen.weight += topic.weight * factor;
      if (ORDER[topic.maxDifficulty] > ORDER[seen.maxDifficulty])
        seen.maxDifficulty = topic.maxDifficulty;
      seen.includeDescendants ||= topic.includeDescendants;
    }
  }
  return [...merged.values()];
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Papers for the feed, with how much each counts and the scope it covers. */
async function feedPapers(db: Database, userId: string, input: FeedInput, now: Date) {
  const targets = await db.userTargetExam.findMany({
    where: { userId },
    select: { examPaperId: true, isPrimary: true },
  });
  const ids = input.paperIds ?? targets.map((t) => t.examPaperId);
  if (ids.length === 0) throw new FeedError("NO_EXAMS", "choose the exams you are preparing for");
  const papers = await db.examPaper.findMany({
    where: { id: { in: ids }, isActive: true, exam: { isActive: true } },
    select: {
      id: true,
      code: true,
      nameEn: true,
      nameAs: true,
      exam: {
        select: { id: true, nameEn: true, nameAs: true, shortNameEn: true, shortNameAs: true },
      },
    },
  });
  if (papers.length !== new Set(ids).size)
    throw new FeedError("INVALID_SCOPE", "unknown or unavailable paper");
  const events = await db.examEvent.findMany({
    where: {
      type: "EXAM",
      startsAt: { gt: now },
      cycle: {
        examId: { in: papers.map((p) => p.exam.id) },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    },
    select: { examPaperId: true, startsAt: true, cycle: { select: { examId: true } } },
    orderBy: { startsAt: "asc" },
  });
  const primary = new Set(targets.filter((t) => t.isPrimary).map((t) => t.examPaperId));
  return papers.map((paper) => {
    const next = events.find(
      (e) =>
        e.cycle.examId === paper.exam.id && (e.examPaperId === null || e.examPaperId === paper.id),
    );
    const daysLeft = next
      ? Math.ceil((next.startsAt.getTime() - now.getTime()) / 86_400_000)
      : null;
    return { paper, factor: paperFactor({ isPrimary: primary.has(paper.id), daysLeft }), daysLeft };
  });
}

/**
 * Questions from the student's revision lists (due, mistakes, bookmarks) that fall in scope,
 * most useful first. Read from a bounded window, then filtered by topic and level here.
 */
async function fromStates(
  db: Database,
  input: {
    userId: string;
    kind: "due" | "mistakes" | "saved";
    scope: ScopeTopic[];
    levels: Level[];
    skip: Set<string>;
    take: number;
    now: Date;
  },
): Promise<string[]> {
  if (input.take <= 0) return [];
  const where = {
    due: { mastered: false, srsDueAt: { lte: input.now } },
    mistakes: { mastered: false, lastCorrect: false },
    saved: { isBookmarked: true },
  }[input.kind];
  const orderBy = {
    due: { srsDueAt: "asc" as const },
    mistakes: { lastSeenAt: "asc" as const },
    saved: { bookmarkedAt: "desc" as const },
  }[input.kind];
  const states = await db.userQuestionState.findMany({
    where: {
      userId: input.userId,
      ...where,
      question: {
        status: "PUBLISHED",
        difficulty: { in: input.levels },
        OR: [{ validUntil: null }, { validUntil: { gt: input.now } }],
      },
    },
    orderBy,
    take: 300,
    select: {
      questionId: true,
      question: {
        select: {
          topics: { where: { isPrimary: true }, select: { topic: { select: { path: true } } } },
        },
      },
    },
  });
  const out: string[] = [];
  for (const state of states) {
    if (out.length >= input.take) break;
    const path = state.question.topics[0]?.topic.path;
    if (!path || input.skip.has(state.questionId) || !inScope(path, input.scope)) continue;
    out.push(state.questionId);
  }
  return out;
}

/** Topics in scope where the student is weak (enough answers, low mastery). */
async function weakTopics(db: Database, userId: string, scope: ScopeTopic[], now: Date) {
  const progress = await db.userTopicProgress.findMany({
    where: { userId, topicId: { in: scope.map((s) => s.topicId) } },
    select: { topicId: true, answered: true, mastery: true, lastPracticedAt: true },
  });
  const weak = new Set(
    progress
      .filter(
        (p) =>
          topicState({
            answered: p.answered,
            mastery: currentMastery(p.mastery, p.lastPracticedAt, now),
          }) === "WEAK",
      )
      .map((p) => p.topicId),
  );
  return scope.filter((s) => weak.has(s.topicId));
}

/**
 * The home feed: questions as posts, drawn from all the student's exams at once (or the ones
 * chosen), new ones weighted by the syllabus and by how close each exam is, mixed with due
 * revision, recent mistakes and weak topics. Stateless: the phone sends what it already has.
 */
export async function buildFeed(db: Database, userId: string, input: FeedInput, count: number) {
  const now = new Date();
  const papers = await feedPapers(db, userId, input, now);

  // Each paper's own scope (for the "counts for" badge) and the merged one (for picking).
  const paperScopes: Array<{ paperId: string; scope: ScopeTopic[]; factor: number }> = [];
  for (const { paper, factor } of papers) {
    try {
      const scope = await resolveScope(db, { examPaperId: paper.id, subjectId: input.subjectId });
      paperScopes.push({ paperId: paper.id, scope, factor });
    } catch (error) {
      // A paper without a published syllabus, or without the chosen subject, adds nothing.
      if (!(error instanceof ScopeError)) throw error;
    }
  }
  let scope = mergeScopes(paperScopes);
  if (input.topicIds) {
    const topics: ScopeTopic[] = [];
    for (const topicId of input.topicIds) topics.push(...(await resolveScope(db, { topicId })));
    scope = mergeScopes([{ scope: topics, factor: 1 }]);
  }
  if (scope.length === 0)
    throw new FeedError("INVALID_SCOPE", "nothing to practise in these exams yet");

  const levels: Level[] = input.levels ?? [...LEVELS];
  const skip = new Set(input.exclude);
  const reasons = new Map<string, FeedReason>();
  const add = (ids: string[], reason: FeedReason) => {
    for (const id of ids) {
      if (reasons.has(id)) continue;
      reasons.set(id, reason);
      skip.add(id);
    }
  };
  const fresh = async (topics: ScopeTopic[], take: number, reason: FeedReason, pyqOnly = false) => {
    if (take <= 0 || topics.length === 0) return;
    const picked = await pickQuestions(db, {
      userId,
      scope: topics,
      levels,
      count: take,
      exclude: [...skip],
      pyqOnly,
    });
    add(shuffle(picked.ids), reason);
  };
  const states = (kind: "due" | "mistakes" | "saved", take: number) =>
    fromStates(db, { userId, kind, scope, levels, skip, take, now });

  if (input.show === "MISTAKES") add(await states("mistakes", count), "MISTAKE");
  else if (input.show === "SAVED") add(await states("saved", count), "SAVED");
  else if (input.show === "PYQ") await fresh(scope, count, "PYQ", true);
  else if (input.show === "NEW") await fresh(scope, count, "NEW");
  else {
    add(await states("due", Math.ceil(count * 0.2)), "REVISION");
    add(await states("mistakes", Math.ceil(count * 0.1)), "MISTAKE");
    await fresh(await weakTopics(db, userId, scope, now), Math.ceil(count * 0.15), "WEAK");
    await fresh(scope, count - reasons.size, "NEW");
  }

  const questions = await loadQuestions(db, shuffle([...reasons.keys()]), userId);
  const stats = await db.questionStats.findMany({
    where: { questionId: { in: questions.map((q) => q.id) }, attempts: { gte: 20 } },
    select: { questionId: true, attempts: true, correct: true },
  });
  const pct = new Map(stats.map((s) => [s.questionId, Math.round((s.correct / s.attempts) * 100)]));
  const items: FeedItem[] = interleave(questions, (q) => q.topic?.id ?? null).map((question) => ({
    question,
    paperIds: question.topic
      ? paperScopes.filter((p) => inScope(question.topic!.path, p.scope)).map((p) => p.paperId)
      : [],
    reason:
      question.pyqYear && reasons.get(question.id) === "NEW" ? "PYQ" : reasons.get(question.id)!,
    correctPct: pct.get(question.id) ?? null,
  }));
  return {
    items,
    papers: papers.map(({ paper, daysLeft }) => ({
      id: paper.id,
      code: paper.code,
      nameEn: paper.nameEn,
      nameAs: paper.nameAs,
      exam: paper.exam,
      daysLeft,
    })),
  };
}

export function registerFeed(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  app.post("/feed", async (c) => {
    const body = await readBody(c, feedBody);
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const allowed = await allowance(db, redis, userId, null, body.data.count);
    if (allowed.blocked) return c.json(allowed.blocked, 402);
    try {
      return c.json(await buildFeed(db, userId, body.data, allowed.count));
    } catch (error) {
      if (error instanceof FeedError)
        return c.json({ error: error.code, message: error.message }, 422);
      if (error instanceof ScopeError)
        return c.json({ error: "INVALID_SCOPE", message: error.message }, 422);
      throw error;
    }
  });
}
