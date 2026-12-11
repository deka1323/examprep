import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf, dailyGoalFor, practiceAllowance } from "../billing/access.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { istDate } from "./learning.ts";
import { loadQuestions } from "./questions.ts";
import { levelsFor, pickQuestions, resolveScope, ScopeError } from "./selection.ts";
import { attemptBody, submitAttempt, SubmitError } from "./submit.ts";

const practiceBody = z
  .object({
    examPaperId: z.uuid().optional(),
    subjectId: z.uuid().optional(),
    topicId: z.uuid().optional(),
    mode: z.enum(["EASY", "MEDIUM", "HARD", "MIXED", "ADAPTIVE"]).default("MIXED"),
    count: z.number().int().min(5).max(50).default(10),
  })
  .strict();

const revisionSources = ["due", "mistakes", "guesses", "bookmarks"] as const;

/** Today's daily quiz for a paper (built each morning by the content engine). */
export async function todaysDailyQuiz(db: Database, examPaperId: string, now: Date) {
  return db.quiz.findFirst({
    where: {
      kind: "DAILY",
      status: "PUBLISHED",
      examPaperId,
      availableFrom: { lte: now },
      availableUntil: { gt: now },
    },
    include: { questions: { orderBy: { position: "asc" }, select: { questionId: true } } },
  });
}

/** Counts behind the revision screen and the home card. */
export async function revisionCounts(db: Database, userId: string, now: Date) {
  const [due, mistakes, guesses, bookmarks] = await Promise.all([
    db.userQuestionState.count({ where: { userId, mastered: false, srsDueAt: { lte: now } } }),
    db.userQuestionState.count({ where: { userId, mastered: false, lastCorrect: false } }),
    db.userQuestionState.count({ where: { userId, mastered: false, lastGuessed: true } }),
    db.userQuestionState.count({ where: { userId, isBookmarked: true } }),
  ]);
  return { due, mistakes, guesses, bookmarks };
}

/** 402 when the free tier's daily questions are used up; otherwise how many may be served. */
export async function allowance(
  db: StudentDeps["db"],
  redis: Redis,
  userId: string,
  paperId: string | null,
  wanted: number,
) {
  const a = await practiceAllowance(db, redis, userId, paperId);
  if (a.remaining === null) return { count: wanted };
  if (a.remaining <= 0) return { blocked: { error: "DAILY_LIMIT", limit: a.limit, used: a.used } };
  return { count: Math.min(wanted, a.remaining) };
}

export function registerPractice(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  /** A practice set: never-seen questions first, weighted by the syllabus. */
  app.post("/practice", async (c) => {
    const body = await readBody(c, practiceBody);
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const allowed = await allowance(
      db,
      redis,
      userId,
      body.data.examPaperId ?? null,
      body.data.count,
    );
    if (allowed.blocked) return c.json(allowed.blocked, 402);
    try {
      const scope = await resolveScope(db, body.data);
      const levels = await levelsFor(db, body.data.mode, userId, scope);
      const picked = await pickQuestions(db, { userId, scope, levels, count: allowed.count });
      return c.json({
        questions: await loadQuestions(db, picked.ids, userId),
        unseen: picked.unseen,
        levels,
      });
    } catch (error) {
      if (error instanceof ScopeError)
        return c.json({ error: "INVALID_SCOPE", message: error.message }, 422);
      throw error;
    }
  });

  /**
   * An offline pack: questions for practice without a connection, chosen like online practice
   * (never-seen first, weighted by the syllabus), with the syllabus map the app needs to offer
   * practice by subject and topic offline. Bounded in size: cheap phones and costly data.
   */
  app.post("/packs", async (c) => {
    const body = await readBody(
      c,
      z
        .object({ examPaperId: z.uuid(), size: z.number().int().min(20).max(400).default(150) })
        .strict(),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: body.data.examPaperId, status: "PUBLISHED" },
      include: {
        subjects: { include: { topics: { include: { topic: { select: { path: true } } } } } },
      },
    });
    if (!syllabus)
      return c.json(
        { error: "INVALID_SCOPE", message: "this paper has no published syllabus yet" },
        422,
      );
    const scope = await resolveScope(db, { examPaperId: body.data.examPaperId });
    const picked = await pickQuestions(db, {
      userId,
      scope,
      levels: ["EASY", "MEDIUM", "HARD"],
      count: body.data.size,
    });
    return c.json({
      examPaperId: body.data.examPaperId,
      generatedAt: new Date().toISOString(),
      unseen: picked.unseen,
      topics: syllabus.subjects.flatMap((s) =>
        s.topics.map((t) => ({
          subjectId: s.subjectId,
          topicId: t.topicId,
          path: t.topic.path,
          includeDescendants: t.includeDescendants,
          maxDifficulty: t.maxDifficulty,
        })),
      ),
      questions: await loadQuestions(db, picked.ids, userId),
    });
  });

  app.get("/daily-quiz", async (c) => {
    const paperId = z.uuid().safeParse(c.req.query("paperId"));
    if (!paperId.success)
      return c.json(
        { error: "VALIDATION", issues: [{ path: "paperId", message: "required" }] },
        400,
      );
    const userId = c.get("student").id;
    const now = new Date();
    const quiz = await todaysDailyQuiz(db, paperId.data, now);
    if (!quiz) return c.json({ error: "NOT_FOUND", message: "no daily quiz today yet" }, 404);
    const done = await db.attempt.findFirst({
      where: { userId, quizId: quiz.id, status: "SUBMITTED" },
      select: { id: true, correctCount: true, questionCount: true },
    });
    return c.json({
      id: quiz.id,
      titleEn: quiz.titleEn,
      titleAs: quiz.titleAs,
      date: istDate(quiz.availableFrom ?? now),
      done,
      questions: await loadQuestions(
        db,
        quiz.questions.map((q) => q.questionId),
        userId,
      ),
    });
  });

  app.post("/attempts", async (c) => {
    const body = await readBody(c, attemptBody);
    if (!body.ok) return body.response;
    try {
      const userId = c.get("student").id;
      const summary = await submitAttempt(db, userId, body.data);
      // The day's target follows the plan (submitAttempt only knows the student's own goal).
      const { limits } = await accessOf(db, redis, userId, null);
      return c.json({
        ...summary,
        today: { ...summary.today, goal: dailyGoalFor(limits, summary.today.goal) },
      });
    } catch (error) {
      if (error instanceof SubmitError)
        return c.json({ error: error.code, message: error.message }, 422);
      throw error;
    }
  });

  app.get("/revision", async (c) =>
    c.json(await revisionCounts(db, c.get("student").id, new Date())),
  );

  /** A revision set: due reviews (most overdue first), mistakes, guesses or bookmarks. */
  app.post("/revision", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          source: z.enum(revisionSources),
          count: z.number().int().min(5).max(50).default(10),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const allowed = await allowance(db, redis, userId, null, body.data.count);
    if (allowed.blocked) return c.json(allowed.blocked, 402);
    const live = {
      status: "PUBLISHED" as const,
      OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
    };
    const where = {
      due: { userId, mastered: false, srsDueAt: { lte: new Date() } },
      mistakes: { userId, mastered: false, lastCorrect: false },
      guesses: { userId, mastered: false, lastGuessed: true },
      bookmarks: { userId, isBookmarked: true },
    }[body.data.source];
    const orderBy = {
      due: { srsDueAt: "asc" as const },
      mistakes: { lastSeenAt: "asc" as const },
      guesses: { lastSeenAt: "asc" as const },
      bookmarks: { bookmarkedAt: "desc" as const },
    }[body.data.source];
    const states = await db.userQuestionState.findMany({
      where: { ...where, question: live },
      orderBy,
      take: allowed.count,
      select: { questionId: true },
    });
    return c.json({
      questions: await loadQuestions(
        db,
        states.map((s) => s.questionId),
        userId,
      ),
    });
  });

  /** Bookmark, private note, or "I've got this" (stop revising it). */
  app.put("/questions/:id/state", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({
          bookmarked: z.boolean().optional(),
          note: z.string().trim().max(1000).nullable().optional(),
          mastered: z.boolean().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const exists = await db.question.count({ where: { id: id.data, status: { not: "RETIRED" } } });
    if (!exists) return c.json({ error: "NOT_FOUND" }, 404);
    const now = new Date();
    const userId = c.get("student").id;
    const { bookmarked, note, mastered } = body.data;
    const fields = {
      ...(bookmarked === undefined
        ? {}
        : { isBookmarked: bookmarked, bookmarkedAt: bookmarked ? now : null }),
      ...(note === undefined ? {} : { note: note || null }),
      ...(mastered === undefined ? {} : { mastered, ...(mastered ? { srsDueAt: null } : {}) }),
    };
    const state = await db.userQuestionState.upsert({
      where: { userId_questionId: { userId, questionId: id.data } },
      create: { userId, questionId: id.data, firstSeenAt: now, lastSeenAt: now, ...fields },
      update: fields,
      select: { isBookmarked: true, note: true, mastered: true },
    });
    return c.json({ bookmarked: state.isBookmarked, note: state.note, mastered: state.mastered });
  });

  app.post("/questions/:id/report", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({
          reason: z.enum([
            "WRONG_ANSWER",
            "WRONG_EXPLANATION",
            "TYPO",
            "UNCLEAR",
            "TRANSLATION",
            "OUTDATED",
            "OTHER",
          ]),
          language: z.enum(["AS", "EN"]),
          note: z.string().trim().max(1000).nullable().default(null),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const exists = await db.question.count({ where: { id: id.data } });
    if (!exists) return c.json({ error: "NOT_FOUND" }, 404);
    const userId = c.get("student").id;
    // One open report per student per question: repeated taps don't pile up.
    const open = await db.questionReport.findFirst({
      where: { questionId: id.data, userId, status: "OPEN" },
      select: { id: true },
    });
    if (open) return c.json({ id: open.id });
    const report = await db.questionReport.create({
      data: { questionId: id.data, userId, ...body.data },
      select: { id: true },
    });
    return c.json(report, 201);
  });
}
