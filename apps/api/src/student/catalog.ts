import type { Database } from "@examprep/db";
import { z } from "zod";

import type { StudentApp, StudentDeps } from "./context.ts";
import { currentMastery, topicState } from "./learning.ts";

const FINISHED_CYCLES = ["COMPLETED", "CANCELLED"] as const;

/** Upcoming dates for an exam's live recruitment cycles, nearest first. */
export async function examInfo(
  db: Database,
  examId: string,
  examPaperId: string | null,
  now: Date,
) {
  const cycles = await db.examCycle.findMany({
    where: { examId, status: { notIn: [...FINISHED_CYCLES] } },
    orderBy: { year: "desc" },
    include: {
      events: {
        where: examPaperId ? { OR: [{ examPaperId: null }, { examPaperId }] } : {},
        orderBy: { startsAt: "asc" },
      },
    },
  });
  return cycles.map((cycle) => {
    const examEvent = cycle.events.find((e) => e.type === "EXAM" && e.startsAt > now);
    return {
      id: cycle.id,
      label: cycle.label,
      year: cycle.year,
      status: cycle.status,
      vacancies: cycle.vacancies,
      officialUrl: cycle.officialUrl,
      notificationUrl: cycle.notificationUrl,
      notesEn: cycle.notesEn,
      notesAs: cycle.notesAs,
      events: cycle.events.map((e) => ({
        id: e.id,
        type: e.type,
        titleEn: e.titleEn,
        titleAs: e.titleAs,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        isTentative: e.isTentative,
        linkUrl: e.linkUrl,
      })),
      countdown: examEvent
        ? {
            startsAt: examEvent.startsAt,
            isTentative: examEvent.isTentative,
            daysLeft: Math.ceil((examEvent.startsAt.getTime() - now.getTime()) / 86_400_000),
          }
        : null,
    };
  });
}

export function registerCatalog(app: StudentApp, { db }: StudentDeps) {
  /** Exams students can prepare for, with their papers (only active ones). */
  app.get("/catalog", async (c) => {
    const exams = await db.exam.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
      include: {
        body: { select: { code: true, nameEn: true, nameAs: true } },
        papers: {
          where: { isActive: true },
          orderBy: [{ sortOrder: "asc" }, { nameEn: "asc" }],
          include: {
            syllabi: { where: { status: "PUBLISHED" }, select: { id: true } },
            _count: { select: { petStandards: { where: { isActive: true } } } },
          },
        },
      },
    });
    return c.json(
      exams
        .filter((exam) => exam.papers.length > 0)
        .map((exam) => ({
          id: exam.id,
          code: exam.code,
          nameEn: exam.nameEn,
          nameAs: exam.nameAs,
          shortNameEn: exam.shortNameEn,
          shortNameAs: exam.shortNameAs,
          category: exam.category,
          body: exam.body,
          papers: exam.papers.map((paper) => ({
            id: paper.id,
            code: paper.code,
            nameEn: paper.nameEn,
            nameAs: paper.nameAs,
            qualificationLevel: paper.qualificationLevel,
            ready: paper.syllabi.length > 0,
            hasPhysicalTest: paper._count.petStandards > 0,
          })),
        })),
    );
  });

  /**
   * One paper as the Practice tab shows it: the published syllabus by subject and topic, with
   * how many questions each has and the student's progress on it.
   */
  app.get("/papers/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const paper = await db.examPaper.findFirst({
      where: { id: id.data, isActive: true, exam: { isActive: true } },
      include: { exam: { select: { id: true, nameEn: true, nameAs: true } } },
    });
    if (!paper) return c.json({ error: "NOT_FOUND" }, 404);
    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: paper.id, status: "PUBLISHED" },
      include: {
        subjects: {
          orderBy: { sortOrder: "asc" },
          include: {
            subject: { select: { id: true, code: true, nameEn: true, nameAs: true } },
            topics: {
              orderBy: { topic: { path: "asc" } },
              include: { topic: { select: { id: true, path: true, nameEn: true, nameAs: true } } },
            },
          },
        },
      },
    });
    const userId = c.get("student").id;
    const topicIds = syllabus?.subjects.flatMap((s) => s.topics.map((t) => t.topicId)) ?? [];
    const [counts, progress] = await Promise.all([
      publishedCounts(db, syllabus?.id ?? null),
      db.userTopicProgress.findMany({ where: { userId } }),
    ]);
    const now = new Date();
    // Progress is kept per topic; a syllabus topic that includes sub-topics adds theirs up.
    const progressFor = (path: string, includeDescendants: boolean) => {
      const rows = progress.filter((p) => {
        const topicPath = pathOf.get(p.topicId);
        return topicPath === path || (includeDescendants && topicPath?.startsWith(`${path}/`));
      });
      const answered = rows.reduce((n, r) => n + r.answered, 0);
      const correct = rows.reduce((n, r) => n + r.correct, 0);
      const mastery = answered
        ? rows.reduce(
            (n, r) => n + currentMastery(r.mastery, r.lastPracticedAt, now) * r.answered,
            0,
          ) / answered
        : 0;
      return {
        answered,
        correct,
        mastery: Math.round(mastery * 100) / 100,
        state: topicState({ answered, mastery }),
      };
    };
    const topicRows = await db.topic.findMany({
      where: { id: { in: progress.map((p) => p.topicId) } },
      select: { id: true, path: true },
    });
    const pathOf = new Map(topicRows.map((t) => [t.id, t.path]));

    return c.json({
      id: paper.id,
      code: paper.code,
      nameEn: paper.nameEn,
      nameAs: paper.nameAs,
      exam: paper.exam,
      syllabus: syllabus
        ? {
            totalQuestions: syllabus.totalQuestions,
            totalMarks: syllabus.totalMarks === null ? null : Number(syllabus.totalMarks),
            durationMinutes: syllabus.durationMinutes,
            negativeMarkPerWrong: Number(syllabus.negativeMarkPerWrong),
            subjects: syllabus.subjects.map((s) => {
              const topics = s.topics.map((t) => ({
                id: t.topic.id,
                nameEn: t.topic.nameEn,
                nameAs: t.topic.nameAs,
                questions: counts.get(t.id) ?? 0,
                progress: progressFor(t.topic.path, t.includeDescendants),
              }));
              return {
                id: s.subject.id,
                nameEn: s.titleEn ?? s.subject.nameEn,
                nameAs: s.titleAs ?? s.subject.nameAs,
                questionCount: s.questionCount,
                marks: s.marks === null ? null : Number(s.marks),
                topics,
                started: topics.filter((t) => t.progress.answered > 0).length,
              };
            }),
          }
        : null,
      topicsStarted: topicIds.length
        ? new Set(progress.filter((p) => topicIds.includes(p.topicId)).map((p) => p.topicId)).size
        : 0,
    });
  });

  app.get("/papers/:id/exam-info", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const paper = await db.examPaper.findUnique({
      where: { id: id.data },
      select: { id: true, examId: true },
    });
    if (!paper) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(await examInfo(db, paper.examId, paper.id, new Date()));
  });
}

/** Published, unexpired questions per syllabus topic (descendants included, within ceilings). */
async function publishedCounts(db: Database, syllabusId: string | null) {
  if (!syllabusId) return new Map<string, number>();
  const rows = await db.$queryRaw<Array<{ id: string; n: number }>>`
    SELECT st.id::text AS id, count(DISTINCT q.id)::int AS n
      FROM syllabus_subjects ss
      JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
      JOIN topics root ON root.id = st.topic_id
      JOIN topics t ON t.id = root.id OR (st.include_descendants AND t.path LIKE root.path || '/%')
      JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
      JOIN questions q ON q.id = qt.question_id
     WHERE ss.syllabus_id = ${syllabusId}::uuid AND q.status = 'PUBLISHED'
       AND q.difficulty <= st.max_difficulty
       AND (q.valid_until IS NULL OR q.valid_until > now())
     GROUP BY st.id`;
  return new Map(rows.map((r) => [r.id, r.n]));
}
