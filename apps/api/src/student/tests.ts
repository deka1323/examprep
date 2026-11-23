import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { Redis } from "../redis.ts";
import {
  deadlineOf,
  finishTestAttempt,
  loadTestKey,
  phaseOf,
  SUBMIT_GRACE_MS,
  type SectionScore,
  type TestAnswer,
} from "../tests/scoring.ts";
import type { StudentApp } from "./context.ts";
import { loadQuestions, type AppQuestion } from "./questions.ts";

const answersBody = z
  .object({
    answers: z
      .array(
        z
          .object({
            questionId: z.uuid(),
            selectedOption: z.number().int().min(0).max(5).nullable(),
            guessed: z.boolean().default(false),
            timeMs: z
              .number()
              .int()
              .min(0)
              .max(6 * 60 * 60 * 1000)
              .default(0),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

/** The latest answers of a test in progress, so a crash or a dead battery loses nothing. */
export const checkpointKey = (attemptId: string) => `test:checkpoint:${attemptId}`;

export async function readCheckpoint(redis: Redis, attemptId: string): Promise<TestAnswer[]> {
  const raw = await redis.get(checkpointKey(attemptId));
  return raw ? (JSON.parse(raw) as TestAnswer[]) : [];
}

/** A question during a live test: no key, no explanations (those come once the window closes). */
function withoutKey(q: AppQuestion) {
  const translations = Object.fromEntries(
    Object.entries(q.translations).map(([lang, t]) => [
      lang,
      { ...t, explanation: null, optionRationales: null },
    ]),
  );
  return { ...q, correctOption: null, translations };
}

/** Paid tests need an active plan for the paper (or all papers); free ones only an account. */
async function hasAccess(
  db: Database,
  userId: string,
  test: { isFree: boolean; examPaperId: string },
  now: Date,
) {
  if (test.isFree) return true;
  const entitlement = await db.entitlement.findFirst({
    where: {
      userId,
      revokedAt: null,
      startsAt: { lte: now },
      endsAt: { gt: now },
      OR: [{ examPaperId: null }, { examPaperId: test.examPaperId }],
    },
    select: { id: true },
  });
  return Boolean(entitlement);
}

export function registerTests(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  /** Mock tests for a paper: upcoming, live and past, with the student's own attempt. */
  app.get("/papers/:id/tests", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const { id: userId } = c.get("student");
    const now = new Date();
    const tests = await db.test.findMany({
      where: { examPaperId: id.data, status: { not: "DRAFT" }, opensAt: { not: null } },
      orderBy: { opensAt: "desc" },
      take: 100,
      include: {
        series: { select: { id: true, titleEn: true, titleAs: true } },
        _count: { select: { questions: true } },
        attempts: { where: { userId }, select: { id: true, status: true, score: true } },
      },
    });
    const access = await Promise.all(tests.map((t) => hasAccess(db, userId, t, now)));
    return c.json(
      tests.map((t, i) => ({
        id: t.id,
        kind: t.kind,
        titleEn: t.titleEn,
        titleAs: t.titleAs,
        series: t.series,
        durationMinutes: t.durationMinutes,
        totalMarks: Number(t.totalMarks),
        questionCount: t._count.questions,
        opensAt: t.opensAt,
        closesAt: t.closesAt,
        resultsAt: t.resultsAt,
        phase: phaseOf(t, now),
        isFree: t.isFree,
        locked: !access[i],
        myAttempt: t.attempts[0]
          ? {
              id: t.attempts[0].id,
              status: t.attempts[0].status,
              score: Number(t.attempts[0].score),
            }
          : null,
      })),
    );
  });

  /** Starts (or resumes) the student's one attempt at a live test. */
  app.post("/tests/:id/start", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({ clientAttemptId: z.string().min(8).max(64), language: z.enum(["AS", "EN"]) })
        .strict(),
    );
    if (!body.ok) return body.response;
    const student = c.get("student");
    if (student.isAnonymous) {
      return c.json(
        {
          error: "SIGN_IN_REQUIRED",
          message: "sign in with your phone number to take ranked tests",
        },
        403,
      );
    }
    const now = new Date();
    const test = await db.test.findUnique({
      where: { id: id.data },
      include: { sections: { orderBy: { position: "asc" } } },
    });
    if (!test || phaseOf(test, now) === null) return c.json({ error: "NOT_FOUND" }, 404);
    if (phaseOf(test, now) !== "live")
      return c.json({ error: "NOT_OPEN", message: "this test is not open now" }, 409);
    if (!(await hasAccess(db, student.id, test, now)))
      return c.json({ error: "LOCKED", message: "this test needs a plan" }, 402);

    let attempt = await db.attempt.findFirst({ where: { userId: student.id, testId: test.id } });
    if (attempt && attempt.status !== "IN_PROGRESS") {
      return c.json(
        {
          error: "ALREADY_TAKEN",
          message: "you have already taken this test",
          attemptId: attempt.id,
        },
        409,
      );
    }
    if (!attempt) {
      try {
        attempt = await db.attempt.create({
          data: {
            userId: student.id,
            kind: "TEST",
            clientAttemptId: body.data.clientAttemptId,
            testId: test.id,
            examPaperId: test.examPaperId,
            mode: "MIXED",
            language: body.data.language,
            questionCount: 0,
            startedAt: now,
          },
        });
      } catch {
        // Started at the same moment from another request: use that one.
        attempt = await db.attempt.findFirstOrThrow({
          where: { userId: student.id, testId: test.id },
        });
      }
    }
    const deadline = deadlineOf(test, attempt.startedAt);
    if (now.getTime() > deadline.getTime() + SUBMIT_GRACE_MS) {
      return c.json(
        {
          error: "TIME_UP",
          message: "the time for this attempt has run out",
          attemptId: attempt.id,
        },
        409,
      );
    }
    const order = await db.testQuestion.findMany({
      where: { testId: test.id },
      orderBy: { position: "asc" },
      select: { questionId: true, sectionId: true, position: true },
    });
    const questions = await loadQuestions(
      db,
      order.map((q) => q.questionId),
      student.id,
    );
    return c.json({
      attemptId: attempt.id,
      testId: test.id,
      titleEn: test.titleEn,
      titleAs: test.titleAs,
      instructionsEn: test.instructionsEn,
      instructionsAs: test.instructionsAs,
      startedAt: attempt.startedAt,
      deadline,
      serverTime: now,
      sections: test.sections.map((s) => ({
        id: s.id,
        titleEn: s.titleEn,
        titleAs: s.titleAs,
        questionCount: s.questionCount,
        marksPerQuestion: Number(s.marksPerQuestion),
        negativeMark: Number(s.negativeMark),
      })),
      questions: questions.map((q, i) => ({ ...withoutKey(q), sectionId: order[i]!.sectionId })),
      saved: await readCheckpoint(redis, attempt.id),
    });
  });

  async function ownAttempt(attemptId: string, userId: string) {
    const attempt = await db.attempt.findFirst({
      where: { id: attemptId, userId, kind: "TEST" },
      include: { test: true },
    });
    return attempt?.test ? { attempt, test: attempt.test } : null;
  }

  app.put("/test-attempts/:id/checkpoint", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, answersBody);
    if (!body.ok) return body.response;
    const found = await ownAttempt(id.data, c.get("student").id);
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    if (found.attempt.status !== "IN_PROGRESS") return c.json({ error: "FINISHED" }, 409);
    const deadline = deadlineOf(found.test, found.attempt.startedAt);
    if (Date.now() > deadline.getTime() + SUBMIT_GRACE_MS) return c.json({ error: "TIME_UP" }, 409);
    const ttl = Math.ceil((deadline.getTime() - Date.now()) / 1000) + 24 * 60 * 60;
    await redis.set(checkpointKey(id.data), JSON.stringify(body.data.answers), "EX", ttl);
    return c.json({ ok: true });
  });

  app.post("/test-attempts/:id/submit", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, answersBody);
    if (!body.ok) return body.response;
    const found = await ownAttempt(id.data, c.get("student").id);
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    const now = new Date();
    if (found.attempt.status === "IN_PROGRESS") {
      const late =
        now.getTime() > deadlineOf(found.test, found.attempt.startedAt).getTime() + SUBMIT_GRACE_MS;
      // Too late: the last checkpoint counts, as if the time had run out.
      const answers = late ? await readCheckpoint(redis, id.data) : body.data.answers;
      await finishTestAttempt(db, {
        attemptId: id.data,
        answers,
        status: late ? "EXPIRED" : "SUBMITTED",
        now,
      });
      await redis.del(checkpointKey(id.data));
    }
    return c.json(await resultView(db, id.data, now));
  });

  app.get("/test-attempts/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const found = await ownAttempt(id.data, c.get("student").id);
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(await resultView(db, id.data, new Date()));
  });
}

/**
 * What a student sees after a test: the score at once; the solutions once the window has closed
 * (so answers don't leak while others are still sitting it); rank, percentile and analysis once
 * results are published.
 */
async function resultView(db: Database, attemptId: string, now: Date) {
  const attempt = await db.attempt.findUniqueOrThrow({
    where: { id: attemptId },
    include: {
      test: true,
      testResult: true,
      answers: { select: { questionId: true, selectedOption: true, isCorrect: true } },
    },
  });
  const test = attempt.test!;
  const phase = phaseOf(test, now);
  const result = attempt.testResult;
  const candidates =
    phase === "results" ? await db.testResult.count({ where: { testId: test.id } }) : null;
  let solutions: Array<
    AppQuestion & { selectedOption: number | null; isCorrect: boolean | null }
  > | null = null;
  if (attempt.status !== "IN_PROGRESS" && (phase === "closed" || phase === "results")) {
    const key = await loadTestKey(db, test.id);
    const ids = [...(key?.questions.keys() ?? [])];
    const mine = new Map(attempt.answers.map((a) => [a.questionId, a]));
    solutions = (await loadQuestions(db, ids, attempt.userId)).map((q) => ({
      ...q,
      selectedOption: mine.get(q.id)?.selectedOption ?? null,
      isCorrect: mine.get(q.id)?.isCorrect ?? null,
    }));
  }
  const weakTopics = result?.weakTopicIds.length
    ? await db.topic.findMany({
        where: { id: { in: result.weakTopicIds } },
        select: { id: true, nameEn: true, nameAs: true },
      })
    : [];
  return {
    attemptId,
    status: attempt.status,
    test: {
      id: test.id,
      titleEn: test.titleEn,
      titleAs: test.titleAs,
      totalMarks: Number(test.totalMarks),
      closesAt: test.closesAt,
      resultsAt: test.resultsAt ?? test.closesAt,
      phase,
    },
    score: Number(attempt.score),
    correct: attempt.correctCount,
    wrong: attempt.wrongCount,
    skipped: attempt.skippedCount,
    durationMs: attempt.durationMs,
    sections: (result?.sectionScores as SectionScore[] | undefined) ?? [],
    rank:
      phase === "results" && result
        ? {
            rank: result.rank,
            of: candidates,
            percentile: result.percentile,
            districtRank: result.districtRank,
          }
        : null,
    weakTopics,
    solutions,
  };
}
