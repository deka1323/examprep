import { Prisma, type Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf, dailyGoalFor } from "../billing/access.ts";
import { freeChoices, proRequired, useFreeChoice } from "../billing/limits.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { istDate } from "./learning.ts";
import { loadQuestions } from "./questions.ts";

/**
 * The most questions of one topic Study works through, in a fixed order (easiest first), so
 * "6 of 40 done" means something. Basic students study one topic per subject (their free topic,
 * changeable after a waiting time); Pro students every topic.
 */
export const TOPIC_SET_MAX = 500;
const SET_SIZE = 10;

const paperList = z
  .string()
  .transform((s) => s.split(",").filter(Boolean))
  .pipe(z.array(z.uuid()).min(1).max(5));

interface FreeSet {
  topicId: string;
  ids: string[];
  seen: Set<string>;
}

/**
 * The free questions of every syllabus topic of the given papers, with the ones the student has
 * already seen. A topic in two papers' syllabi counts once, with the wider of their scopes.
 */
async function freeSets(
  db: Database,
  userId: string,
  paperIds: string[],
): Promise<Map<string, FreeSet>> {
  const rows = await db.$queryRaw<Array<{ topic_id: string; id: string; seen: boolean }>>`
    WITH tp AS (
      SELECT st.topic_id, bool_or(st.include_descendants) AS inc, max(st.max_difficulty) AS maxd
        FROM syllabi sy
        JOIN syllabus_subjects ss ON ss.syllabus_id = sy.id
        JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
       WHERE sy.exam_paper_id = ANY(${paperIds}::uuid[]) AND sy.status = 'PUBLISHED'
       GROUP BY st.topic_id
    ),
    cand AS (
      SELECT DISTINCT tp.topic_id, q.id, q.difficulty, q.number
        FROM tp
        JOIN topics root ON root.id = tp.topic_id
        JOIN topics t ON t.id = root.id OR (tp.inc AND t.path LIKE root.path || '/%')
        JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
        JOIN questions q ON q.id = qt.question_id
       WHERE q.status = 'PUBLISHED'
         AND (q.valid_until IS NULL OR q.valid_until > now())
         AND q.difficulty <= tp.maxd
    ),
    ranked AS (
      SELECT cand.*, row_number() OVER (PARTITION BY topic_id ORDER BY difficulty, number) AS rn
        FROM cand
    )
    SELECT r.topic_id::text, r.id::text, st.question_id IS NOT NULL AS seen
      FROM ranked r
      LEFT JOIN user_question_states st
             ON st.user_id = ${userId}::uuid AND st.question_id = r.id AND st.seen_count > 0
     WHERE r.rn <= ${TOPIC_SET_MAX}
     ORDER BY r.topic_id, r.rn`;
  const sets = new Map<string, FreeSet>();
  for (const row of rows) {
    let set = sets.get(row.topic_id);
    if (!set) {
      set = { topicId: row.topic_id, ids: [], seen: new Set() };
      sets.set(row.topic_id, set);
    }
    set.ids.push(row.id);
    if (row.seen) set.seen.add(row.id);
  }
  return sets;
}

/** The set's questions not attempted yet: attempted ones move to the topic's revision. */
function unseenOnly(ids: string[], seen: Set<string>) {
  return ids.filter((id) => !seen.has(id));
}

interface Attempted {
  topicId: string;
  questionId: string;
  lastCorrect: boolean | null;
  lastGuessed: boolean;
}

/**
 * Every question the student has attempted (in daily practice, Study or anywhere else) that
 * belongs to the given papers' syllabus topics, optionally one subject or one topic. A topic
 * covers its sub-topics where the syllabus says so. "I've got this" questions are left out.
 */
async function attemptedInScope(
  db: Database,
  userId: string,
  paperIds: string[],
  scope: { subjectId?: string; topicId?: string } = {},
): Promise<Attempted[]> {
  const rows = await db.$queryRaw<
    Array<{ topic_id: string; id: string; last_correct: boolean | null; last_guessed: boolean }>
  >`
    WITH tp AS (
      SELECT st.topic_id, bool_or(st.include_descendants) AS inc
        FROM syllabi sy
        JOIN syllabus_subjects ss ON ss.syllabus_id = sy.id
        JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
       WHERE sy.exam_paper_id = ANY(${paperIds}::uuid[]) AND sy.status = 'PUBLISHED'
         ${scope.subjectId ? Prisma.sql`AND ss.subject_id = ${scope.subjectId}::uuid` : Prisma.empty}
         ${scope.topicId ? Prisma.sql`AND st.topic_id = ${scope.topicId}::uuid` : Prisma.empty}
       GROUP BY st.topic_id
    )
    SELECT DISTINCT ON (tp.topic_id, q.id)
           tp.topic_id::text, q.id::text, us.last_correct, us.last_guessed, us.last_seen_at
      FROM tp
      JOIN topics root ON root.id = tp.topic_id
      JOIN topics t ON t.id = root.id OR (tp.inc AND t.path LIKE root.path || '/%')
      JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
      JOIN questions q ON q.id = qt.question_id
      JOIN user_question_states us
        ON us.user_id = ${userId}::uuid AND us.question_id = q.id
       AND us.seen_count > 0 AND NOT us.mastered
     WHERE q.status = 'PUBLISHED' AND (q.valid_until IS NULL OR q.valid_until > now())`;
  return rows.map((r) => ({
    topicId: r.topic_id,
    questionId: r.id,
    lastCorrect: r.last_correct,
    lastGuessed: r.last_guessed,
  }));
}

/** Revision order: wrong, then guessed, then skipped, then right. */
function revisionRank(a: { lastCorrect: boolean | null; lastGuessed: boolean }) {
  if (a.lastCorrect === false) return 0;
  if (a.lastGuessed) return 1;
  if (a.lastCorrect === null) return 2;
  return 3;
}

/** Most revision items returned for one subject or topic. */
const REVISION_MAX = 300;

/** Today's start in India, as an instant. */
function dayStart(now: Date) {
  return new Date(`${istDate(now)}T00:00:00+05:30`);
}

/** Today's daily practice attempts (the daily mix the app marks as such). */
const dailyWhere = (userId: string, now: Date) => ({
  userId,
  isDaily: true,
  status: "SUBMITTED" as const,
  submittedAt: { gte: dayStart(now) },
});

/** Questions answered (not skipped) in today's daily practice. */
export async function dailyAnswered(db: Database, userId: string, now = new Date()) {
  const sum = await db.attempt.aggregate({
    where: dailyWhere(userId, now),
    _sum: { correctCount: true, wrongCount: true },
  });
  return (sum._sum.correctCount ?? 0) + (sum._sum.wrongCount ?? 0);
}

/**
 * Study: every subject and topic of the student's chosen exams (one or several, merged), a free
 * set of questions per topic that does not count against the daily limit, and daily practice
 * (today's goal, and a review of what was answered today).
 */
export function registerStudy(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  app.get("/study", async (c) => {
    const papers = paperList.safeParse(c.req.query("papers") ?? "");
    if (!papers.success)
      return c.json({ error: "VALIDATION", issues: [{ path: "papers", message: "1-5 ids" }] }, 400);
    const userId = c.get("student").id;
    const { limits } = await accessOf(db, redis, userId, null);
    const [syllabi, sets, attempted, choices] = await Promise.all([
      db.syllabus.findMany({
        where: { examPaperId: { in: papers.data }, status: "PUBLISHED" },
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
      }),
      freeSets(db, userId, papers.data),
      attemptedInScope(db, userId, papers.data),
      limits.studyOneTopic ? freeChoices(db, userId, "STUDY_TOPIC", limits) : null,
    ]);
    const attemptedByTopic = new Map<string, Set<string>>();
    for (const a of attempted) {
      let ids = attemptedByTopic.get(a.topicId);
      if (!ids) attemptedByTopic.set(a.topicId, (ids = new Set()));
      ids.add(a.questionId);
    }
    // Keep the student's order of papers, so their main exam's subjects come first.
    syllabi.sort((a, b) => papers.data.indexOf(a.examPaperId) - papers.data.indexOf(b.examPaperId));
    const subjects = new Map<
      string,
      {
        id: string;
        nameEn: string;
        nameAs: string | null;
        paperIds: string[];
        topics: Array<{
          id: string;
          nameEn: string;
          nameAs: string | null;
          free: number;
          done: number;
          attempted: number;
        }>;
      }
    >();
    for (const syllabus of syllabi) {
      for (const s of syllabus.subjects) {
        let subject = subjects.get(s.subjectId);
        if (!subject) {
          subject = {
            id: s.subjectId,
            nameEn: s.titleEn ?? s.subject.nameEn,
            nameAs: s.titleAs ?? s.subject.nameAs,
            paperIds: [],
            topics: [],
          };
          subjects.set(s.subjectId, subject);
        }
        if (!subject.paperIds.includes(syllabus.examPaperId))
          subject.paperIds.push(syllabus.examPaperId);
        for (const t of s.topics) {
          if (subject.topics.some((x) => x.id === t.topicId)) continue;
          const set = sets.get(t.topicId);
          subject.topics.push({
            id: t.topicId,
            nameEn: t.topic.nameEn,
            nameAs: t.topic.nameAs,
            free: set?.ids.length ?? 0,
            done: set?.seen.size ?? 0,
            attempted: attemptedByTopic.get(t.topicId)?.size ?? 0,
          });
        }
      }
    }
    const now = new Date();
    return c.json({
      // Basic: one topic per subject. The first topic studied becomes the free one; another can
      // replace it once `switchAt` has passed.
      oneTopic: limits.studyOneTopic,
      switchAfterDays: limits.switchAfterDays,
      subjects: [...subjects.values()].map((s) => {
        const choice = choices?.get(s.id) ?? null;
        // A free topic no longer in this syllabus doesn't hold the subject's others back.
        const freeTopicId =
          choice && s.topics.some((t) => t.id === choice.choiceId) ? choice.choiceId : null;
        return {
          ...s,
          free: s.topics.reduce((n, t) => n + t.free, 0),
          done: s.topics.reduce((n, t) => n + t.done, 0),
          // A question under two of the subject's topics counts once.
          attempted: new Set(s.topics.flatMap((t) => [...(attemptedByTopic.get(t.id) ?? [])])).size,
          freeTopicId,
          switchAt: freeTopicId && choice ? choice.switchAt : null,
          canSwitch: freeTopicId && choice ? choice.switchAt <= now : false,
          topics: s.topics.map((t) => ({
            ...t,
            locked: limits.studyOneTopic && freeTopicId !== null && t.id !== freeTopicId,
          })),
        };
      }),
    });
  });

  /**
   * A Study set: a topic's free questions not attempted yet, or for a subject ten of its topics'
   * unattempted free questions, spread across topics. Attempted questions are revised instead
   * (GET /study/revision). Not limited by the daily allowance.
   */
  app.post("/study/start", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          paperIds: z.array(z.uuid()).min(1).max(5),
          subjectId: z.uuid().optional(),
          topicId: z.uuid().optional(),
          /** Basic: make this topic the subject's free topic instead of the current one. */
          switchTopic: z.boolean().optional(),
        })
        .strict()
        .refine((b) => b.subjectId || b.topicId, "choose a subject or topic"),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const { limits } = await accessOf(db, redis, userId, null);
    let topicId = body.data.topicId;
    if (limits.studyOneTopic) {
      if (topicId) {
        // The subject this topic is studied under in these papers' syllabi.
        const home = await db.syllabusTopic.findFirst({
          where: {
            topicId,
            syllabusSubject: {
              ...(body.data.subjectId ? { subjectId: body.data.subjectId } : {}),
              syllabus: { examPaperId: { in: body.data.paperIds }, status: "PUBLISHED" },
            },
          },
          select: { syllabusSubject: { select: { subjectId: true } } },
        });
        if (home) {
          const used = await useFreeChoice(db, {
            userId,
            kind: "STUDY_TOPIC",
            scope: home.syllabusSubject.subjectId,
            wanted: topicId,
            switchTo: body.data.switchTopic ?? false,
            limits,
          });
          if (!used.ok)
            return proRequired(c, "STUDY_TOPIC", {
              subjectId: home.syllabusSubject.subjectId,
              freeTopicId: used.current,
              switchAt: used.switchAt,
              canSwitch: used.canSwitch,
            });
        }
      } else {
        // A subject set is the free topic's questions; without one, the student picks a topic.
        const choice = (await freeChoices(db, userId, "STUDY_TOPIC", limits)).get(
          body.data.subjectId!,
        );
        if (!choice)
          return proRequired(c, "STUDY_TOPIC", {
            subjectId: body.data.subjectId,
            freeTopicId: null,
            needsChoice: true,
          });
        topicId = choice.choiceId;
      }
    }
    const sets = await freeSets(db, userId, body.data.paperIds);
    let ids: string[];
    if (topicId) {
      const set = sets.get(topicId);
      ids = set ? unseenOnly(set.ids, set.seen).slice(0, SET_SIZE) : [];
    } else {
      const topics = await db.syllabusTopic.findMany({
        where: {
          syllabusSubject: {
            subjectId: body.data.subjectId,
            syllabus: { examPaperId: { in: body.data.paperIds }, status: "PUBLISHED" },
          },
        },
        select: { topicId: true },
      });
      const inSubject = [...new Set(topics.map((t) => t.topicId))].flatMap((id) => {
        const set = sets.get(id);
        return set ? [set] : [];
      });
      // Round-robin across topics, so a subject set spreads over its topics.
      const queues = inSubject.map((s) => unseenOnly(s.ids, s.seen));
      const picked: string[] = [];
      for (let i = 0; queues.some((q) => i < q.length); i++)
        for (const q of queues) {
          const id = q[i];
          if (id && !picked.includes(id)) picked.push(id);
        }
      ids = picked.slice(0, SET_SIZE);
    }
    if (ids.length === 0) return c.json({ questions: [] });
    return c.json({ questions: await loadQuestions(db, ids, userId) });
  });

  /**
   * Revision for one subject or topic: every question the student has attempted there (from
   * daily practice, Study or elsewhere), each with their last answer, wrong ones first, then
   * guessed, skipped and right; within each, the longest unseen first.
   */
  app.get("/study/revision", async (c) => {
    const query = z
      .object({ papers: paperList, subjectId: z.uuid().optional(), topicId: z.uuid().optional() })
      .refine((q) => q.subjectId || q.topicId, "choose a subject or topic")
      .safeParse({
        papers: c.req.query("papers") ?? "",
        subjectId: c.req.query("subjectId"),
        topicId: c.req.query("topicId"),
      });
    if (!query.success) return c.json({ error: "VALIDATION" }, 400);
    const userId = c.get("student").id;
    const { papers, subjectId, topicId } = query.data;
    const attempted = await attemptedInScope(
      db,
      userId,
      papers,
      topicId ? { topicId } : { subjectId },
    );
    const byQuestion = new Map<string, Attempted>();
    for (const a of attempted) byQuestion.set(a.questionId, a);
    const ids = [...byQuestion.keys()];
    if (ids.length === 0) return c.json({ items: [] });
    const [states, answers] = await Promise.all([
      db.userQuestionState.findMany({
        where: { userId, questionId: { in: ids } },
        select: { questionId: true, lastSeenAt: true },
      }),
      db.$queryRaw<Array<{ question_id: string; selected_option: number | null }>>`
        SELECT DISTINCT ON (question_id) question_id::text, selected_option
          FROM attempt_answers
         WHERE user_id = ${userId}::uuid AND question_id = ANY(${ids}::uuid[])
         ORDER BY question_id, answered_at DESC`,
    ]);
    const seenAt = new Map(states.map((s) => [s.questionId, s.lastSeenAt.getTime()]));
    const selected = new Map(answers.map((a) => [a.question_id, a.selected_option]));
    const ordered = [...byQuestion.values()]
      .sort(
        (a, b) =>
          revisionRank(a) - revisionRank(b) ||
          (seenAt.get(a.questionId) ?? 0) - (seenAt.get(b.questionId) ?? 0),
      )
      .slice(0, REVISION_MAX);
    const questions = await loadQuestions(
      db,
      ordered.map((a) => a.questionId),
      userId,
    );
    const byId = new Map(questions.map((q) => [q.id, q]));
    return c.json({
      items: ordered.flatMap((a) => {
        const question = byId.get(a.questionId);
        return question
          ? [
              {
                question,
                selected: selected.get(a.questionId) ?? null,
                correct: a.lastCorrect,
                guessed: a.lastGuessed,
              },
            ]
          : [];
      }),
    });
  });

  /** Today's daily practice: answered so far against the student's daily goal. */
  app.get("/daily", async (c) => {
    const userId = c.get("student").id;
    const [answered, profile, access] = await Promise.all([
      dailyAnswered(db, userId),
      db.studentProfile.findUnique({ where: { userId }, select: { dailyGoalQuestions: true } }),
      // Daily practice is across all exams, like its allowance.
      accessOf(db, redis, userId, null),
    ]);
    const goal = dailyGoalFor(access.limits, profile?.dailyGoalQuestions);
    return c.json({ answered, goal, done: answered >= goal });
  });

  /** The questions answered in today's daily practice, each with the student's last answer. */
  app.get("/daily/review", async (c) => {
    const userId = c.get("student").id;
    const answers = await db.attemptAnswer.findMany({
      where: { userId, attempt: dailyWhere(userId, new Date()) },
      orderBy: { answeredAt: "asc" },
      select: { questionId: true, selectedOption: true, isCorrect: true },
    });
    const last = new Map<string, { selected: number | null; correct: boolean | null }>();
    for (const a of answers)
      last.set(a.questionId, { selected: a.selectedOption, correct: a.isCorrect });
    const questions = await loadQuestions(db, [...last.keys()], userId);
    return c.json({
      items: questions.map((question) => ({ question, ...last.get(question.id)! })),
    });
  });
}
