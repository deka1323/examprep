import { Prisma, type Database } from "@examprep/db";
import { z } from "zod";

import { accessOf } from "../billing/access.ts";
import { proRequired } from "../billing/limits.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { daysBefore, weekStart } from "./fitness-rules.ts";
import { fitnessRecord, petReadiness } from "./fitness.ts";
import { daysBetween, istDate } from "./learning.ts";
import {
  accuracy,
  change,
  FADING_AFTER_DAYS,
  likelyScore,
  readiness,
  SLOW_FACTOR,
  topicCredit,
  topicStatus,
  trend,
  WEAK_AFTER,
  weightedShare,
  type TopicStatus,
} from "./progress-rules.ts";

/**
 * The progress analysis: one request per tab of the Progress screen.
 *
 * - GET /progress: study for one exam paper over 7, 30, 45 or 60 days: questions a day and the
 *   trend, accuracy, syllabus covered (exam → subject → topic), difficulty and question types,
 *   speed against the exam's time, guesses, changed answers, negative marks, revision, fading
 *   topics, an exam readiness score with a likely score, and what to focus on next.
 * - GET /progress/tests: mock tests of the paper, with score, percentile and rank trends.
 * - GET /progress/fitness: workouts over the period, and the paper's physical test readiness.
 *
 * A question counts for an exam when its primary topic is in that paper's published syllabus.
 */

const PERIODS = [7, 30, 45, 60] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const query = z.object({
  paperId: z.uuid().optional(),
  days: z.coerce
    .number()
    .refine((d) => (PERIODS as readonly number[]).includes(d), "7, 30, 45 or 60")
    .default(30),
});

/** The paper asked for, or the student's main exam. Null when they have none. */
async function choosePaper(db: Database, userId: string, paperId: string | undefined) {
  const select = {
    id: true,
    nameEn: true,
    nameAs: true,
    examId: true,
    exam: { select: { nameEn: true, nameAs: true, shortNameEn: true, shortNameAs: true } },
  } as const;
  if (paperId) return db.examPaper.findFirst({ where: { id: paperId, isActive: true }, select });
  const target = await db.userTargetExam.findFirst({
    where: { userId, examPaper: { isActive: true } },
    orderBy: [{ isPrimary: "desc" }, { addedAt: "asc" }],
    select: { examPaper: { select } },
  });
  return target?.examPaper ?? null;
}

/** The next exam date for the paper (the exam's cycle, this paper's date when it has one). */
async function nextExamDate(db: Database, examId: string, paperId: string, now: Date) {
  const event = await db.examEvent.findFirst({
    where: {
      type: "EXAM",
      startsAt: { gt: now },
      OR: [{ examPaperId: null }, { examPaperId: paperId }],
      cycle: { examId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
    },
    orderBy: { startsAt: "asc" },
    select: { startsAt: true, isTentative: true },
  });
  return event;
}

/** Each question of the paper's syllabus mapped to its syllabus topic, as a CTE body. */
function questionScope(syllabusId: string) {
  return Prisma.sql`
    SELECT DISTINCT ON (qt.question_id) qt.question_id, st.topic_id AS root
      FROM syllabus_subjects ss
      JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
      JOIN topics r ON r.id = st.topic_id
      JOIN topics t ON t.id = r.id OR (st.include_descendants AND t.path LIKE r.path || '/%')
      JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
     WHERE ss.syllabus_id = ${syllabusId}::uuid
     ORDER BY qt.question_id, length(r.path) DESC`;
}

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);

export function registerProgress(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  /** Whether the student's plan includes the analysis (Pro does, Basic doesn't). */
  async function proOnly(userId: string) {
    const { limits } = await accessOf(db, redis, userId, null);
    return limits.progress;
  }

  app.get("/progress", async (c) => {
    if (!(await proOnly(c.get("student").id))) return proRequired(c, "PROGRESS");
    const q = query.safeParse({ paperId: c.req.query("paperId"), days: c.req.query("days") });
    if (!q.success) return c.json({ error: "VALIDATION" }, 400);
    const userId = c.get("student").id;
    const paper = await choosePaper(db, userId, q.data.paperId);
    if (!paper) return c.json({ error: "NO_EXAM" }, 404);
    const days = q.data.days;
    const now = new Date();
    const today = istDate(now);
    const from = daysBefore(today, days - 1);
    const prevFrom = daysBefore(today, 2 * days - 1);
    const since30 = daysBefore(today, 29);
    const istStart = (date: string) => new Date(`${date}T00:00:00+05:30`);

    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: paper.id, status: "PUBLISHED" },
      orderBy: { version: "desc" },
      include: {
        subjects: {
          orderBy: { sortOrder: "asc" },
          include: {
            subject: { select: { id: true, nameEn: true, nameAs: true } },
            topics: {
              orderBy: { topic: { path: "asc" } },
              include: { topic: { select: { id: true, nameEn: true, nameAs: true } } },
            },
          },
        },
      },
    });
    const scope = syllabus ? questionScope(syllabus.id) : null;

    const [examEvent, profile, stats, perDay, topicRows, timeRows, mixRows, revisionRow, mocks] =
      await Promise.all([
        nextExamDate(db, paper.examId, paper.id, now),
        db.studentProfile.findUnique({ where: { userId }, select: { dailyGoalQuestions: true } }),
        db.userStats.findUnique({
          where: { userId },
          select: { currentStreak: true, longestStreak: true },
        }),
        // Answers a day in this exam, over this period and the one before.
        scope
          ? db.$queryRaw<
              Array<{
                d: string;
                answered: bigint;
                correct: bigint;
                wrong: bigint;
                skipped: bigint;
                time_ms: bigint;
              }>
            >`
            WITH qs AS (${scope})
            SELECT (aa.answered_at AT TIME ZONE 'Asia/Kolkata')::date::text AS d,
                   count(*) FILTER (WHERE aa.selected_option IS NOT NULL) AS answered,
                   count(*) FILTER (WHERE aa.is_correct) AS correct,
                   count(*) FILTER (WHERE aa.is_correct = false) AS wrong,
                   count(*) FILTER (WHERE aa.selected_option IS NULL) AS skipped,
                   coalesce(sum(aa.time_ms) FILTER (WHERE aa.selected_option IS NOT NULL), 0)
                     AS time_ms
              FROM attempt_answers aa
              JOIN qs ON qs.question_id = aa.question_id
             WHERE aa.user_id = ${userId}::uuid AND aa.answered_at >= ${istStart(prevFrom)}
             GROUP BY 1`
          : [],
        // Every topic of the syllabus: questions attempted, answers right and wrong, last seen.
        scope
          ? db.$queryRaw<
              Array<{
                root: string;
                attempted: bigint;
                correct: bigint;
                wrong: bigint;
                last_seen: Date | null;
              }>
            >`
            WITH qs AS (${scope})
            SELECT qs.root::text AS root, count(*) AS attempted,
                   sum(us.correct_count) AS correct, sum(us.wrong_count) AS wrong,
                   max(us.last_seen_at) AS last_seen
              FROM user_question_states us
              JOIN qs ON qs.question_id = us.question_id
             WHERE us.user_id = ${userId}::uuid AND us.seen_count > 0
             GROUP BY qs.root`
          : [],
        // Time per answered question in each topic.
        scope
          ? db.$queryRaw<Array<{ root: string; answered: bigint; time_ms: bigint }>>`
            WITH qs AS (${scope})
            SELECT qs.root::text AS root, count(*) AS answered, sum(aa.time_ms) AS time_ms
              FROM attempt_answers aa
              JOIN qs ON qs.question_id = aa.question_id
             WHERE aa.user_id = ${userId}::uuid AND aa.selected_option IS NOT NULL
             GROUP BY qs.root`
          : [],
        // This period's answers by difficulty and question type, with guesses and changes.
        scope
          ? db.$queryRaw<
              Array<{
                difficulty: string;
                format: string;
                answered: bigint;
                correct: bigint;
                guessed: bigint;
                guessed_right: bigint;
                changed: bigint;
                changed_wrong: bigint;
              }>
            >`
            WITH qs AS (${scope})
            SELECT q.difficulty::text AS difficulty, q.format::text AS format,
                   count(*) AS answered,
                   count(*) FILTER (WHERE aa.is_correct) AS correct,
                   count(*) FILTER (WHERE aa.confidence = 'GUESS') AS guessed,
                   count(*) FILTER (WHERE aa.confidence = 'GUESS' AND aa.is_correct) AS guessed_right,
                   count(*) FILTER (WHERE aa.changed_count > 0) AS changed,
                   count(*) FILTER (WHERE aa.changed_count > 0 AND aa.is_correct = false)
                     AS changed_wrong
              FROM attempt_answers aa
              JOIN qs ON qs.question_id = aa.question_id
              JOIN questions q ON q.id = aa.question_id
             WHERE aa.user_id = ${userId}::uuid AND aa.selected_option IS NOT NULL
               AND aa.answered_at >= ${istStart(from)}
             GROUP BY 1, 2`
          : [],
        // Revision waiting in this exam.
        scope
          ? db.$queryRaw<Array<{ due: bigint; mistakes: bigint }>>`
            WITH qs AS (${scope})
            SELECT count(*) FILTER (WHERE us.srs_due_at <= now()) AS due,
                   count(*) FILTER (WHERE us.last_correct = false) AS mistakes
              FROM user_question_states us
              JOIN qs ON qs.question_id = us.question_id
             WHERE us.user_id = ${userId}::uuid AND NOT us.mastered`
          : [{ due: 0n, mistakes: 0n }],
        db.testResult.findMany({
          where: { userId, test: { examPaperId: paper.id } },
          orderBy: { computedAt: "desc" },
          take: 3,
          select: { percentile: true },
        }),
      ]);

    // Days the daily goal was met (daily practice is across all exams).
    const goal = profile?.dailyGoalQuestions ?? 30;
    const dailyRows = await db.$queryRaw<Array<{ d: string; answered: bigint }>>`
      SELECT (submitted_at AT TIME ZONE 'Asia/Kolkata')::date::text AS d,
             sum(correct_count + wrong_count) AS answered
        FROM attempts
       WHERE user_id = ${userId}::uuid AND is_daily AND status = 'SUBMITTED'
         AND submitted_at >= ${istStart(from)}
       GROUP BY 1`;
    const goalDays = dailyRows.filter((r) => n(r.answered) >= goal).length;

    // ---- The period -----------------------------------------------------------------------
    const byDay = new Map(perDay.map((r) => [r.d, r]));
    const series = Array.from({ length: days }, (_, i) => {
      const d = daysBefore(today, days - 1 - i);
      const r = byDay.get(d);
      return {
        date: d,
        answered: n(r?.answered),
        correct: n(r?.correct),
        wrong: n(r?.wrong),
        skipped: n(r?.skipped),
      };
    });
    const sum = (
      rows: typeof perDay,
      key: "answered" | "correct" | "wrong" | "skipped" | "time_ms",
    ) => rows.reduce((t, r) => t + n(r[key]), 0);
    const current = perDay.filter((r) => r.d >= from);
    const previous = perDay.filter((r) => r.d < from);
    const answered = sum(current, "answered");
    const correct = sum(current, "correct");
    const wrong = sum(current, "wrong");
    const prevAnswered = sum(previous, "answered");
    const acc = accuracy(correct, wrong);
    const prevAcc = accuracy(sum(previous, "correct"), sum(previous, "wrong"));
    const activeDays = series.filter((d) => d.answered + d.skipped > 0).length;
    const activeDays30 = perDay.filter((r) => r.d >= since30).length;

    // ---- The syllabus -----------------------------------------------------------------------
    const byTopic = new Map(topicRows.map((r) => [r.root, r]));
    const timeByTopic = new Map(timeRows.map((r) => [r.root, r]));
    const durationMs = (syllabus?.durationMinutes ?? 0) * 60_000;
    const targetTimeMs =
      syllabus?.totalQuestions && durationMs
        ? Math.round(durationMs / syllabus.totalQuestions)
        : null;
    const seen = new Set<string>();
    const subjects = (syllabus?.subjects ?? []).map((s) => {
      const topics = s.topics
        .filter((t) => !seen.has(t.topicId) && seen.add(t.topicId))
        .map((t) => {
          const row = byTopic.get(t.topicId);
          const time = timeByTopic.get(t.topicId);
          const counts = {
            attempted: n(row?.attempted),
            correct: n(row?.correct),
            wrong: n(row?.wrong),
          };
          const timed = n(time?.answered);
          const lastSeen = row?.last_seen ?? null;
          return {
            id: t.topicId,
            nameEn: t.topic.nameEn,
            nameAs: t.topic.nameAs,
            weight: Number(t.weight),
            ...counts,
            accuracy: pct(accuracy(counts.correct, counts.wrong)),
            status: topicStatus(counts) as TopicStatus,
            avgTimeMs: timed ? Math.round(n(time?.time_ms) / timed) : null,
            timed,
            lastPracticedAt: lastSeen,
            daysSince: lastSeen ? Math.floor((now.getTime() - lastSeen.getTime()) / DAY_MS) : null,
          };
        });
      const totals = topics.reduce(
        (a, t) => ({ correct: a.correct + t.correct, wrong: a.wrong + t.wrong }),
        { correct: 0, wrong: 0 },
      );
      return {
        id: s.subjectId,
        nameEn: s.titleEn ?? s.subject.nameEn,
        nameAs: s.titleAs ?? s.subject.nameAs,
        questionCount: s.questionCount,
        marks: s.marks === null ? null : Number(s.marks),
        total: topics.length,
        completed: topics.filter((t) => t.status === "COMPLETED").length,
        started: topics.filter((t) => t.status !== "NOT_STARTED").length,
        attempted: topics.reduce((a, t) => a + t.attempted, 0),
        accuracy: pct(accuracy(totals.correct, totals.wrong)),
        coveredPct: Math.round(
          weightedShare(topics, (t) => (t.status === "COMPLETED" ? 1 : 0)) * 100,
        ),
        topics,
      };
    });
    const allTopics = subjects.flatMap((s) =>
      s.topics.map((t) => ({ ...t, subjectId: s.id, subjectEn: s.nameEn, subjectAs: s.nameAs })),
    );
    const attemptedAll = allTopics.reduce((a, t) => a + t.attempted, 0);
    const count = (status: TopicStatus) => allTopics.filter((t) => t.status === status).length;
    const fading = allTopics.filter(
      (t) => t.status === "COMPLETED" && (t.daysSince ?? 0) >= FADING_AFTER_DAYS,
    );
    const slow = targetTimeMs
      ? allTopics.filter(
          (t) => t.timed >= WEAK_AFTER && (t.avgTimeMs ?? 0) > targetTimeMs * SLOW_FACTOR,
        )
      : [];

    // ---- Readiness --------------------------------------------------------------------------
    // Recent accuracy: the last 60 days in this exam (or this period's, when longer).
    const recent = perDay.filter((r) => r.d >= daysBefore(today, 59));
    const recentAcc = accuracy(sum(recent, "correct"), sum(recent, "wrong"));
    const mockPercentile = mocks.length
      ? mocks.reduce((a, m) => a + m.percentile, 0) / mocks.length
      : null;
    const ready = readiness({
      attempted: attemptedAll,
      coverage: weightedShare(allTopics, topicCredit),
      accuracy:
        recentAcc ??
        accuracy(
          allTopics.reduce((a, t) => a + t.correct, 0),
          allTopics.reduce((a, t) => a + t.wrong, 0),
        ),
      mockPercentile,
      activeDays30,
    });
    const likely =
      syllabus?.totalQuestions && syllabus.totalMarks
        ? likelyScore(
            {
              totalQuestions: syllabus.totalQuestions,
              totalMarks: Number(syllabus.totalMarks),
              negativeMarkPerWrong: Number(syllabus.negativeMarkPerWrong),
            },
            subjects,
            attemptedAll,
          )
        : null;

    // ---- Mix, guesses and changes this period ------------------------------------------------
    const group = (key: "difficulty" | "format") => {
      const out = new Map<string, { answered: number; correct: number }>();
      for (const r of mixRows) {
        const g = out.get(r[key]) ?? { answered: 0, correct: 0 };
        g.answered += n(r.answered);
        g.correct += n(r.correct);
        out.set(r[key], g);
      }
      return [...out.entries()].map(([k, v]) => ({
        [key]: k,
        ...v,
        accuracy: pct(v.answered ? v.correct / v.answered : null),
      }));
    };
    const total = (key: "guessed" | "guessed_right" | "changed" | "changed_wrong") =>
      mixRows.reduce((a, r) => a + n(r[key]), 0);
    const negative = Number(syllabus?.negativeMarkPerWrong ?? 0);
    const markPer =
      syllabus?.totalQuestions && syllabus.totalMarks
        ? Number(syllabus.totalMarks) / syllabus.totalQuestions
        : 1;
    const guessed = total("guessed");
    const guessedRight = total("guessed_right");

    // ---- Focus next: weak first, then slow, fading, and the biggest topics not started --------
    const topicRef = (t: (typeof allTopics)[number]) => ({
      topicId: t.id,
      subjectId: t.subjectId,
      nameEn: t.nameEn,
      nameAs: t.nameAs,
      subjectEn: t.subjectEn,
      subjectAs: t.subjectAs,
    });
    const focus = [
      ...allTopics
        .filter((t) => t.status === "WEAK")
        .sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0))
        .map((t) => ({ ...topicRef(t), reason: "WEAK" as const, accuracy: t.accuracy })),
      ...slow
        .sort((a, b) => (b.avgTimeMs ?? 0) - (a.avgTimeMs ?? 0))
        .map((t) => ({ ...topicRef(t), reason: "SLOW" as const, avgTimeMs: t.avgTimeMs })),
      ...fading.map((t) => ({ ...topicRef(t), reason: "FADING" as const, daysSince: t.daysSince })),
      ...allTopics
        .filter((t) => t.status === "NOT_STARTED")
        .sort((a, b) => b.weight - a.weight)
        .map((t) => ({ ...topicRef(t), reason: "NOT_STARTED" as const })),
    ]
      .filter((f, i, all) => all.findIndex((x) => x.topicId === f.topicId) === i)
      .slice(0, 5);

    return c.json({
      paper: { id: paper.id, nameEn: paper.nameEn, nameAs: paper.nameAs, exam: paper.exam },
      exam: examEvent
        ? {
            date: istDate(examEvent.startsAt),
            tentative: examEvent.isTentative,
            daysLeft: daysBetween(today, istDate(examEvent.startsAt)),
          }
        : null,
      days,
      readiness: { ...ready, likely },
      period: {
        from,
        to: today,
        answered,
        prevAnswered,
        answeredChange: change(answered, prevAnswered),
        perDay: Math.round((answered / days) * 10) / 10,
        correct,
        wrong,
        skipped: sum(current, "skipped"),
        accuracy: pct(acc),
        prevAccuracy: pct(prevAcc),
        avgTimeMs: answered ? Math.round(sum(current, "time_ms") / answered) : null,
        timeMs: sum(current, "time_ms"),
        activeDays,
        goal,
        goalDays,
        trend: trend(series.map((d) => d.answered)),
        series,
      },
      streak: { current: stats?.currentStreak ?? 0, longest: stats?.longestStreak ?? 0 },
      coverage: {
        topics: allTopics.length,
        completed: count("COMPLETED"),
        practising: count("PRACTISING"),
        weak: count("WEAK"),
        notStarted: count("NOT_STARTED"),
        coveredPct: Math.round(
          weightedShare(allTopics, (t) => (t.status === "COMPLETED" ? 1 : 0)) * 100,
        ),
        startedPct: Math.round(
          weightedShare(allTopics, (t) => (t.status === "NOT_STARTED" ? 0 : 1)) * 100,
        ),
        subjects: subjects.map((s) => ({
          ...s,
          topics: s.topics.map(({ timed: _timed, ...t }) => t),
        })),
      },
      difficulty: group("difficulty"),
      formats: group("format"),
      speed: {
        avgTimeMs: answered ? Math.round(sum(current, "time_ms") / answered) : null,
        targetTimeMs,
        slow: slow.map((t) => ({ ...topicRef(t), avgTimeMs: t.avgTimeMs })),
      },
      guesses: {
        guessed,
        guessedRight,
        rightTotal: correct,
        // Net marks the guesses earned under the exam's marking (negative marks included).
        netMarks:
          Math.round((guessedRight * markPer - (guessed - guessedRight) * negative) * 100) / 100,
      },
      changed: { changed: total("changed"), endedWrong: total("changed_wrong") },
      negative:
        negative > 0
          ? { perWrong: negative, wrong, marksLost: Math.round(wrong * negative * 100) / 100 }
          : null,
      revision: { due: n(revisionRow[0]?.due), mistakes: n(revisionRow[0]?.mistakes) },
      fading: fading.map((t) => ({ ...topicRef(t), daysSince: t.daysSince })),
      focus,
    });
  });

  /** Mock tests of the paper: each result, and how the scores move. */
  app.get("/progress/tests", async (c) => {
    if (!(await proOnly(c.get("student").id))) return proRequired(c, "PROGRESS");
    const q = query.safeParse({ paperId: c.req.query("paperId"), days: 30 });
    if (!q.success) return c.json({ error: "VALIDATION" }, 400);
    const userId = c.get("student").id;
    const paper = await choosePaper(db, userId, q.data.paperId);
    if (!paper) return c.json({ error: "NO_EXAM" }, 404);
    const results = await db.testResult.findMany({
      where: { userId, test: { examPaperId: paper.id } },
      orderBy: { computedAt: "asc" },
      take: 50,
      select: {
        testId: true,
        score: true,
        rank: true,
        percentile: true,
        districtRank: true,
        sectionScores: true,
        computedAt: true,
        test: { select: { titleEn: true, titleAs: true, kind: true, totalMarks: true } },
        attempt: {
          select: { correctCount: true, wrongCount: true, skippedCount: true, submittedAt: true },
        },
      },
    });
    const rows = results.map((r) => {
      const max = Number(r.test.totalMarks);
      return {
        testId: r.testId,
        titleEn: r.test.titleEn,
        titleAs: r.test.titleAs,
        kind: r.test.kind,
        date: istDate(r.attempt.submittedAt ?? r.computedAt),
        score: Number(r.score),
        maxScore: max,
        scorePct: max ? Math.round((Number(r.score) / max) * 1000) / 10 : null,
        percentile: Math.round(r.percentile * 10) / 10,
        rank: r.rank,
        districtRank: r.districtRank,
        correct: r.attempt.correctCount,
        wrong: r.attempt.wrongCount,
        skipped: r.attempt.skippedCount,
        accuracy: pct(accuracy(r.attempt.correctCount, r.attempt.wrongCount)),
        sections: r.sectionScores,
      };
    });
    const pcts = rows.map((r) => r.scorePct ?? 0);
    return c.json({
      paper: { id: paper.id, nameEn: paper.nameEn, nameAs: paper.nameAs, exam: paper.exam },
      results: rows,
      summary: rows.length
        ? {
            taken: rows.length,
            bestPct: Math.max(...pcts),
            averagePct: Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10,
            latestPercentile: rows.at(-1)!.percentile,
            trend: rows.length >= 2 ? trend(pcts).direction : null,
          }
        : null,
    });
  });

  /** Workouts over the period, and the physical test readiness of the paper. */
  app.get("/progress/fitness", async (c) => {
    if (!(await proOnly(c.get("student").id))) return proRequired(c, "PROGRESS");
    const q = query.safeParse({ paperId: c.req.query("paperId"), days: c.req.query("days") });
    if (!q.success) return c.json({ error: "VALIDATION" }, 400);
    const userId = c.get("student").id;
    const now = new Date();
    const today = istDate(now);
    const days = q.data.days;
    const from = daysBefore(today, days - 1);
    const prevFrom = daysBefore(today, 2 * days - 1);
    const day = (d: string) => new Date(`${d}T00:00:00Z`);
    const [record, activities, logs] = await Promise.all([
      fitnessRecord(db, userId, today),
      db.fitnessActivity.findMany({
        where: { userId, flagged: false, date: { gte: day(prevFrom) } },
        select: { kind: true, date: true, distanceM: true, movingSeconds: true, bestEfforts: true },
      }),
      db.fitnessLog.findMany({
        where: { userId, date: { gte: day(prevFrom) } },
        select: { kind: true, date: true, value: true },
      }),
    ]);
    const pet = await petReadiness(db, userId, record);
    const paperPet = q.data.paperId
      ? (pet.find((p) => p.paperId === q.data.paperId) ?? null)
      : (pet[0] ?? null);

    const inPeriod = <T extends { date: Date }>(xs: T[]) =>
      xs.filter((x) => istDate(x.date) >= from);
    const before = <T extends { date: Date }>(xs: T[]) => xs.filter((x) => istDate(x.date) < from);
    const distance = (xs: typeof activities) => {
      const out: Record<string, number> = {};
      for (const a of xs) out[a.kind] = (out[a.kind] ?? 0) + a.distanceM;
      return out;
    };
    const activeDates = (acts: typeof activities, ls: typeof logs) =>
      new Set([...acts.map((a) => istDate(a.date)), ...ls.map((l) => istDate(l.date))]);
    const nowActs = inPeriod(activities);
    const nowLogs = inPeriod(logs);
    const active = activeDates(nowActs, nowLogs);
    const prevActive = activeDates(before(activities), before(logs));

    const series = Array.from({ length: days }, (_, i) => {
      const d = daysBefore(today, days - 1 - i);
      return {
        date: d,
        distanceM: nowActs
          .filter((a) => istDate(a.date) === d)
          .reduce((t, a) => t + a.distanceM, 0),
        logs: nowLogs.filter((l) => istDate(l.date) === d).length,
      };
    });

    // Weekly bests for the run distances the physical test sets (e.g. 1600 m), to show the trend.
    const runDistances = [
      ...new Set(
        (paperPet?.standards ?? [])
          .filter((s) => s.kind === "RUN" && s.distanceM)
          .map((s) => s.distanceM!),
      ),
    ];
    const weeks = [...new Set(series.map((d) => weekStart(d.date)))];
    const runTrend = runDistances.map((distanceM) => ({
      distanceM,
      weeks: weeks.map((week) => {
        let best: number | null = null;
        for (const a of nowActs) {
          if (a.kind !== "RUN" || weekStart(istDate(a.date)) !== week) continue;
          const efforts = (a.bestEfforts ?? {}) as Record<string, number>;
          const t =
            efforts[String(distanceM)] ??
            (a.distanceM >= distanceM && a.distanceM < distanceM * 1.05 ? a.movingSeconds : null);
          if (t !== null && (best === null || t < best)) best = t;
        }
        return { week, bestSeconds: best };
      }),
    }));
    // Logged exercises (jumps, pull-ups…): the best of each week.
    const logKinds = [...new Set(nowLogs.map((l) => l.kind))];
    const logTrend = logKinds.map((kind) => ({
      kind,
      weeks: weeks.map((week) => {
        const values = nowLogs
          .filter((l) => l.kind === kind && weekStart(istDate(l.date)) === week)
          .map((l) => l.value);
        return { week, best: values.length ? Math.max(...values) : null };
      }),
    }));

    return c.json({
      days,
      pet: paperPet,
      period: {
        from,
        to: today,
        activeDays: active.size,
        prevActiveDays: prevActive.size,
        workouts: nowActs.length + new Set(nowLogs.map((l) => `${istDate(l.date)}-${l.kind}`)).size,
        distanceM: distance(nowActs),
        prevDistanceM: distance(before(activities)),
        movingSeconds: nowActs.reduce((t, a) => t + a.movingSeconds, 0),
        series,
      },
      runTrend,
      logTrend,
      bests: { logs: record.best, efforts: record.efforts, longest: record.longest },
    });
  });
}
