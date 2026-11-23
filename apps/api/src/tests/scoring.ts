import type { Database } from "@examprep/db";

import { cappedPoints, istDate, POINTS, type Level } from "../student/learning.ts";
import { recordLearning, type GradedAnswer } from "../student/submit.ts";

/** Where a test is in its life, from its times (the worker also moves the stored status). */
export type TestPhase = "upcoming" | "live" | "closed" | "results";

export function phaseOf(
  test: { status: string; opensAt: Date | null; closesAt: Date | null },
  now: Date,
): TestPhase | null {
  if (test.status === "DRAFT" || !test.opensAt || !test.closesAt) return null;
  if (test.status === "RESULTS_PUBLISHED") return "results";
  if (now < test.opensAt) return "upcoming";
  if (now < test.closesAt) return "live";
  return "closed";
}

/** An attempt must end by its own time limit or the window's close, whichever is first. */
export function deadlineOf(
  test: { durationMinutes: number; closesAt: Date | null },
  startedAt: Date,
): Date {
  const own = startedAt.getTime() + test.durationMinutes * 60_000;
  return new Date(Math.min(own, test.closesAt?.getTime() ?? own));
}

/** Answers arriving this long after the deadline still count (slow networks on submit). */
export const SUBMIT_GRACE_MS = 2 * 60_000;

export interface TestAnswer {
  questionId: string;
  selectedOption: number | null;
  guessed?: boolean;
  timeMs?: number;
}

export interface TestKey {
  testId: string;
  examPaperId: string;
  sections: Array<{
    id: string;
    titleEn: string;
    titleAs: string | null;
    marksPerQuestion: number;
    negativeMark: number;
  }>;
  questions: Map<
    string,
    {
      position: number;
      sectionId: string;
      correctOption: number;
      difficulty: Level;
      topicId: string | null;
    }
  >;
  totalMarks: number;
}

export async function loadTestKey(db: Database, testId: string): Promise<TestKey | null> {
  const test = await db.test.findUnique({
    where: { id: testId },
    include: {
      sections: { orderBy: { position: "asc" } },
      questions: {
        orderBy: { position: "asc" },
        include: {
          question: {
            select: {
              correctOption: true,
              difficulty: true,
              topics: { where: { isPrimary: true }, select: { topicId: true } },
            },
          },
        },
      },
    },
  });
  if (!test) return null;
  return {
    testId: test.id,
    examPaperId: test.examPaperId,
    totalMarks: Number(test.totalMarks),
    sections: test.sections.map((s) => ({
      id: s.id,
      titleEn: s.titleEn,
      titleAs: s.titleAs,
      marksPerQuestion: Number(s.marksPerQuestion),
      negativeMark: Number(s.negativeMark),
    })),
    questions: new Map(
      test.questions.map((q) => [
        q.questionId,
        {
          position: q.position,
          sectionId: q.sectionId,
          correctOption: q.question.correctOption,
          difficulty: q.question.difficulty,
          topicId: q.question.topics[0]?.topicId ?? null,
        },
      ]),
    ),
  };
}

export interface SectionScore {
  sectionId: string;
  titleEn: string;
  titleAs: string | null;
  score: number;
  maxScore: number;
  correct: number;
  wrong: number;
  skipped: number;
  timeMs: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Scores answers against the key with each section's marks and negative marking. Questions not
 * answered count as skipped; answers for questions outside the test are ignored.
 */
export function scoreTest(key: TestKey, answers: TestAnswer[], answeredAt: Date) {
  const given = new Map(
    answers.filter((a) => key.questions.has(a.questionId)).map((a) => [a.questionId, a]),
  );
  const sectionOf = new Map(key.sections.map((s) => [s.id, s]));
  const perSection = new Map<string, SectionScore>(
    key.sections.map((s) => [
      s.id,
      {
        sectionId: s.id,
        titleEn: s.titleEn,
        titleAs: s.titleAs,
        score: 0,
        maxScore: 0,
        correct: 0,
        wrong: 0,
        skipped: 0,
        timeMs: 0,
      },
    ]),
  );
  const byTopic = new Map<string, { asked: number; right: number }>();
  const graded: Array<GradedAnswer & { position: number; timeMs: number }> = [];
  for (const [questionId, q] of key.questions) {
    const section = sectionOf.get(q.sectionId)!;
    const row = perSection.get(q.sectionId)!;
    const answer = given.get(questionId);
    const selected = answer?.selectedOption ?? null;
    const isCorrect = selected === null ? null : selected === q.correctOption;
    row.maxScore += section.marksPerQuestion;
    row.timeMs += answer?.timeMs ?? 0;
    if (isCorrect === true) {
      row.correct += 1;
      row.score += section.marksPerQuestion;
    } else if (isCorrect === false) {
      row.wrong += 1;
      row.score -= section.negativeMark;
    } else row.skipped += 1;
    if (q.topicId) {
      const t = byTopic.get(q.topicId) ?? { asked: 0, right: 0 };
      t.asked += 1;
      t.right += isCorrect ? 1 : 0;
      byTopic.set(q.topicId, t);
    }
    graded.push({
      questionId,
      position: q.position,
      selectedOption: selected,
      guessed: answer?.guessed ?? false,
      isCorrect,
      difficulty: q.difficulty,
      topicId: q.topicId,
      answeredAt,
      timeMs: answer?.timeMs ?? 0,
    });
  }
  const sections = [...perSection.values()].map((s) => ({
    ...s,
    score: round2(s.score),
    maxScore: round2(s.maxScore),
  }));
  return {
    graded,
    sections,
    score: round2(sections.reduce((n, s) => n + s.score, 0)),
    correct: sections.reduce((n, s) => n + s.correct, 0),
    wrong: sections.reduce((n, s) => n + s.wrong, 0),
    skipped: sections.reduce((n, s) => n + s.skipped, 0),
    // Topics with at least two questions and under half right: what to practise next.
    weakTopicIds: [...byTopic]
      .filter(([, t]) => t.asked >= 2 && t.right / t.asked < 0.5)
      .map(([id]) => id),
  };
}

/**
 * Ends an attempt (submitted by the student, or expired by the worker with its last checkpoint):
 * answers, score, the student's result row (rank filled in when the window closes), what it
 * teaches about the student, and an outbox event. Idempotent: an attempt already ended is left.
 */
export async function finishTestAttempt(
  db: Database,
  input: { attemptId: string; answers: TestAnswer[]; status: "SUBMITTED" | "EXPIRED"; now: Date },
): Promise<boolean> {
  const attempt = await db.attempt.findUnique({ where: { id: input.attemptId } });
  if (!attempt?.testId || attempt.status !== "IN_PROGRESS") return false;
  const key = await loadTestKey(db, attempt.testId);
  if (!key) return false;
  const scored = scoreTest(key, input.answers, input.now);
  const earned = scored.graded.reduce((n, a) => n + (a.isCorrect ? POINTS[a.difficulty] : 0), 0);
  const todayDate = new Date(`${istDate(input.now)}T00:00:00Z`);

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${attempt.userId}, 0))`;
      // Only one of "submit" and "expire" wins.
      const claimed = await tx.attempt.updateMany({
        where: { id: attempt.id, status: "IN_PROGRESS" },
        data: { status: input.status },
      });
      if (claimed.count === 0) return false;
      const usage = await tx.dailyUsage.findUnique({
        where: { userId_date: { userId: attempt.userId, date: todayDate } },
      });
      const points = cappedPoints(earned, usage?.pointsEarned ?? 0);
      await tx.attempt.update({
        where: { id: attempt.id },
        data: {
          questionCount: scored.graded.length,
          correctCount: scored.correct,
          wrongCount: scored.wrong,
          skippedCount: scored.skipped,
          score: scored.score,
          maxScore: key.totalMarks,
          points,
          durationMs: Math.max(0, input.now.getTime() - attempt.startedAt.getTime()),
          submittedAt: input.now,
        },
      });
      await tx.attemptAnswer.createMany({
        data: scored.graded.map((a) => ({
          attemptId: attempt.id,
          questionId: a.questionId,
          userId: attempt.userId,
          position: a.position,
          selectedOption: a.selectedOption,
          isCorrect: a.isCorrect,
          confidence:
            a.selectedOption === null ? null : a.guessed ? ("GUESS" as const) : ("SURE" as const),
          timeMs: a.timeMs,
          answeredAt: input.now,
        })),
      });
      await tx.testResult.create({
        data: {
          testId: key.testId,
          userId: attempt.userId,
          attemptId: attempt.id,
          score: scored.score,
          rank: 0,
          percentile: 0,
          sectionScores: scored.sections as object,
          weakTopicIds: scored.weakTopicIds,
        },
      });
      await recordLearning(tx, {
        userId: attempt.userId,
        kind: "TEST",
        // Only answered questions teach anything; unseen ones in a timed test stay unseen.
        graded: scored.graded.filter((a) => a.selectedOption !== null),
        points,
        now: input.now,
      });
      await tx.outboxEvent.create({
        data: {
          type: "test.attempt_finished",
          aggregateId: attempt.id,
          payload: {
            attemptId: attempt.id,
            testId: key.testId,
            userId: attempt.userId,
            status: input.status,
            points,
          },
        },
      });
      return true;
    },
    { timeout: 20_000 },
  );
}

/**
 * Ranks every finished attempt of a closed test: by score, then by time taken (faster first);
 * percentile = share of candidates scoring below; district rank among students of the same
 * district. One statement, so a re-run gives the same result.
 */
export async function rankTest(db: Database, testId: string): Promise<number> {
  return db.$executeRaw`
    WITH ranked AS (
      SELECT r.id,
             rank() OVER (ORDER BY r.score DESC, a.duration_ms ASC) AS rnk,
             count(*) OVER () AS total,
             count(*) OVER (ORDER BY r.score ASC RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
               - count(*) OVER (PARTITION BY r.score) AS below,
             CASE WHEN p.district_id IS NULL THEN NULL
                  ELSE rank() OVER (PARTITION BY p.district_id ORDER BY r.score DESC, a.duration_ms ASC) END AS district_rnk
        FROM test_results r
        JOIN attempts a ON a.id = r.attempt_id
        LEFT JOIN student_profiles p ON p.user_id = r.user_id
       WHERE r.test_id = ${testId}::uuid
    )
    UPDATE test_results r
       SET rank = ranked.rnk,
           percentile = round((ranked.below::numeric / ranked.total) * 100, 1),
           district_rank = ranked.district_rnk,
           computed_at = now()
      FROM ranked
     WHERE r.id = ranked.id`;
}
