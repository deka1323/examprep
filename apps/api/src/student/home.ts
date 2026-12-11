import { accessOf, dailyGoalFor } from "../billing/access.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { examInfo } from "./catalog.ts";
import { istDate } from "./learning.ts";
import { revisionCounts, todaysDailyQuiz } from "./practice.ts";
import { dailyAnswered } from "./study.ts";

/** Everything the home screen shows, in one request (slow networks: one round trip). */
export function registerHome(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  app.get("/home", async (c) => {
    const { id: userId } = c.get("student");
    const now = new Date();
    const today = new Date(`${istDate(now)}T00:00:00Z`);
    const [profile, primary, usage, stats, revision, answered] = await Promise.all([
      db.studentProfile.findUnique({ where: { userId } }),
      db.userTargetExam.findFirst({
        where: { userId, isPrimary: true },
        include: {
          examPaper: {
            select: {
              id: true,
              nameEn: true,
              nameAs: true,
              exam: { select: { id: true, nameEn: true, nameAs: true } },
            },
          },
        },
      }),
      db.dailyUsage.findUnique({ where: { userId_date: { userId, date: today } } }),
      db.userStats.findUnique({ where: { userId } }),
      revisionCounts(db, userId, now),
      dailyAnswered(db, userId, now),
    ]);
    const paper = primary?.examPaper ?? null;
    const access = await accessOf(db, redis, userId, paper?.id ?? null, now);
    const [quiz, cycles] = paper
      ? await Promise.all([
          todaysDailyQuiz(db, paper.id, now),
          examInfo(db, paper.exam.id, paper.id, now),
        ])
      : [null, []];
    const quizDone = quiz
      ? await db.attempt.count({ where: { userId, quizId: quiz.id, status: "SUBMITTED" } })
      : 0;
    const language = profile?.appLanguage ?? "AS";
    // One tip or motivation a day, the same all day, in the student's language.
    const tips = await db.contentItem.findMany({
      where: {
        status: "PUBLISHED",
        language,
        kind: { in: ["TIP", "MOTIVATION", "STUDY_HACK", "EXAM_STRATEGY"] },
        OR: [{ examPaperId: null }, ...(paper ? [{ examPaperId: paper.id }] : [])],
      },
      select: { id: true, kind: true, title: true, body: true },
      orderBy: { id: "asc" },
    });
    const dayNumber = Math.floor(today.getTime() / 86_400_000);
    const countdown = cycles.find((cycle) => cycle.countdown)?.countdown ?? null;

    return c.json({
      paper,
      dailyQuiz: quiz
        ? { id: quiz.id, questionCount: quiz.questionCount, done: quizDone > 0 }
        : null,
      countdown,
      today: { answered, goal: dailyGoalFor(access.limits, profile?.dailyGoalQuestions) },
      streak: { current: stats?.currentStreak ?? 0, freezes: stats?.streakFreezes ?? 0 },
      revisionDue: revision.due,
      // The plan for the main paper, and the free tier's questions left today (null = no limit).
      plan: {
        tier: access.tier,
        ads: access.limits.ads,
        dailyLimit: access.limits.dailyQuestions,
        remaining:
          access.limits.dailyQuestions === null
            ? null
            : Math.max(0, access.limits.dailyQuestions - (usage?.questionsAnswered ?? 0)),
      },
      tip: tips.length ? tips[dayNumber % tips.length] : null,
    });
  });
}
