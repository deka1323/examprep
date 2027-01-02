import type { Database } from "@examprep/db";

import type { Level } from "./learning.ts";

export type Mode = "EASY" | "MEDIUM" | "HARD" | "MIXED" | "ADAPTIVE";

/** A syllabus topic (or plain topic) the practice draws from. */
export interface ScopeTopic {
  topicId: string;
  path: string;
  weight: number;
  maxDifficulty: Level;
  includeDescendants: boolean;
}

export class ScopeError extends Error {}

/**
 * What "practise this" means: a whole paper (its published syllabus, with topic weights and
 * difficulty ceilings), one subject (within a paper's syllabus when a paper is given) or one
 * topic with its sub-topics.
 */
export async function resolveScope(
  db: Database,
  input: { examPaperId?: string; subjectId?: string; topicId?: string },
): Promise<ScopeTopic[]> {
  if (input.topicId) {
    const topic = await db.topic.findFirst({ where: { id: input.topicId, isActive: true } });
    if (!topic) throw new ScopeError("unknown topic");
    return [
      {
        topicId: topic.id,
        path: topic.path,
        weight: 1,
        maxDifficulty: "HARD",
        includeDescendants: true,
      },
    ];
  }
  if (input.examPaperId) {
    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: input.examPaperId, status: "PUBLISHED" },
      include: {
        subjects: {
          where: input.subjectId ? { subjectId: input.subjectId } : {},
          include: { topics: { include: { topic: { select: { path: true } } } } },
        },
      },
    });
    if (!syllabus) throw new ScopeError("this paper has no published syllabus yet");
    const topics = syllabus.subjects.flatMap((s) =>
      s.topics.map((t) => ({
        topicId: t.topicId,
        path: t.topic.path,
        weight: Number(t.weight),
        maxDifficulty: t.maxDifficulty,
        includeDescendants: t.includeDescendants,
      })),
    );
    if (topics.length === 0) throw new ScopeError("that subject is not part of this paper");
    return topics;
  }
  if (input.subjectId) {
    const roots = await db.topic.findMany({
      where: { subjectId: input.subjectId, isActive: true, parentId: null },
    });
    if (roots.length === 0) throw new ScopeError("unknown subject");
    return roots.map((t) => ({
      topicId: t.id,
      path: t.path,
      weight: 1,
      maxDifficulty: "HARD" as const,
      includeDescendants: true,
    }));
  }
  throw new ScopeError("choose a paper, subject or topic");
}

/** Which difficulty levels a mode draws from. Adaptive follows the student's mastery. */
export async function levelsFor(
  db: Database,
  mode: Mode,
  userId: string,
  scope: ScopeTopic[],
): Promise<Level[]> {
  if (mode === "EASY" || mode === "MEDIUM" || mode === "HARD") return [mode];
  if (mode === "MIXED") return ["EASY", "MEDIUM", "HARD"];
  const progress = await db.userTopicProgress.aggregate({
    where: { userId, topicId: { in: scope.map((s) => s.topicId) } },
    _avg: { mastery: true },
  });
  const mastery = progress._avg.mastery ?? 0;
  if (mastery < 0.35) return ["EASY", "MEDIUM"];
  if (mastery > 0.7) return ["MEDIUM", "HARD"];
  return ["EASY", "MEDIUM", "HARD"];
}

/**
 * Picks practice questions: never-seen ones first, chosen at random in proportion to their
 * syllabus topic's weight (not to how many questions a topic happens to have); only when the
 * student has seen everything in scope, the ones seen longest ago. Easier questions come first.
 */
export async function pickQuestions(
  db: Database,
  input: {
    userId: string;
    scope: ScopeTopic[];
    levels: Level[];
    count: number;
    /** Questions not to pick (e.g. already on the student's feed). */
    exclude?: string[];
    /** Only official previous-year questions. */
    pyqOnly?: boolean;
  },
): Promise<{ ids: string[]; unseen: number }> {
  const { scope } = input;
  const exclude = input.exclude ?? [];
  const pyqOnly = input.pyqOnly ?? false;
  const rows = await db.$queryRaw<Array<{ id: string; difficulty: Level; seen: boolean }>>`
    WITH scope AS (
      SELECT * FROM unnest(
        ${scope.map((s) => s.topicId)}::uuid[], ${scope.map((s) => s.path)}::text[],
        ${scope.map((s) => s.weight)}::float8[], ${scope.map((s) => s.maxDifficulty)}::text[],
        ${scope.map((s) => s.includeDescendants)}::bool[]
      ) AS s(topic_id, path, weight, max_difficulty, include_descendants)
    ),
    candidates AS (
      SELECT DISTINCT ON (q.id) q.id, q.difficulty, s.topic_id AS scope_topic, s.weight,
             st.question_id IS NOT NULL AS seen, st.last_seen_at
        FROM scope s
        JOIN topics t ON t.id = s.topic_id
                      OR (s.include_descendants AND t.path LIKE s.path || '/%')
        JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
        JOIN questions q ON q.id = qt.question_id
        LEFT JOIN user_question_states st
               ON st.user_id = ${input.userId}::uuid AND st.question_id = q.id
       WHERE q.status = 'PUBLISHED'
         AND (q.valid_until IS NULL OR q.valid_until > now())
         AND q.difficulty <= s.max_difficulty::"Difficulty"
         AND q.difficulty::text = ANY(${input.levels}::text[])
         AND NOT (q.id = ANY(${exclude}::uuid[]))
         AND (NOT ${pyqOnly} OR q.origin = 'PYQ_OFFICIAL')
       ORDER BY q.id, length(s.path) DESC
    ),
    counted AS (
      SELECT c.*, count(*) OVER (PARTITION BY scope_topic, seen) AS in_topic FROM candidates c
    )
    SELECT id::text, difficulty::text AS difficulty, seen FROM counted
     ORDER BY seen,
              CASE WHEN seen THEN last_seen_at END ASC,
              -ln(1 - random()) / (weight / in_topic)
     LIMIT ${input.count}`;
  const order = { EASY: 0, MEDIUM: 1, HARD: 2 };
  rows.sort((a, b) => order[a.difficulty] - order[b.difficulty]);
  return { ids: rows.map((r) => r.id), unseen: rows.filter((r) => !r.seen).length };
}

const LEVELS: Level[] = ["EASY", "MEDIUM", "HARD"];

/** How a group game's questions are split by difficulty: 40% easy, 40% medium, the rest hard. */
export function gameMix(count: number): Record<Level, number> {
  const share = Math.round(count * 0.4);
  return { EASY: share, MEDIUM: share, HARD: count - 2 * share };
}

export interface GameCandidate {
  id: string;
  difficulty: Level;
  /** How many of the players have met it before. */
  seenBy: number;
}

/**
 * Fills the mix from candidates in order of preference. Questions nobody has met are used up
 * before any that somebody has; within each, a level that runs short is topped up from the others.
 */
export function fillMix(candidates: GameCandidate[], count: number): GameCandidate[] {
  const left = gameMix(count);
  const chosen = new Map<string, GameCandidate>();
  const take = (q: GameCandidate) => {
    chosen.set(q.id, q);
    left[q.difficulty] -= 1;
  };
  for (const pool of [
    candidates.filter((q) => q.seenBy === 0),
    candidates.filter((q) => q.seenBy > 0),
  ]) {
    for (const q of pool) if (chosen.size < count && left[q.difficulty] > 0) take(q);
    for (const q of pool) if (chosen.size < count && !chosen.has(q.id)) take(q);
  }
  // Warm up with the easier ones.
  return [...chosen.values()].sort(
    (a, b) => LEVELS.indexOf(a.difficulty) - LEVELS.indexOf(b.difficulty),
  );
}

/**
 * Picks one set of questions for a group playing together: a fixed mix of difficulties, at
 * random in proportion to syllabus weight, preferring questions none of the players has met
 * (then those the fewest have met, longest ago first).
 */
export async function pickForGroup(
  db: Database,
  input: { userIds: string[]; scope: ScopeTopic[]; count: number },
): Promise<string[]> {
  const { scope } = input;
  const rows = await db.$queryRaw<GameCandidate[]>`
    WITH scope AS (
      SELECT * FROM unnest(
        ${scope.map((s) => s.topicId)}::uuid[], ${scope.map((s) => s.path)}::text[],
        ${scope.map((s) => s.weight)}::float8[], ${scope.map((s) => s.maxDifficulty)}::text[],
        ${scope.map((s) => s.includeDescendants)}::bool[]
      ) AS s(topic_id, path, weight, max_difficulty, include_descendants)
    ),
    candidates AS (
      SELECT DISTINCT ON (q.id) q.id, q.difficulty, s.topic_id AS scope_topic, s.weight
        FROM scope s
        JOIN topics t ON t.id = s.topic_id
                      OR (s.include_descendants AND t.path LIKE s.path || '/%')
        JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
        JOIN questions q ON q.id = qt.question_id
       WHERE q.status = 'PUBLISHED'
         AND (q.valid_until IS NULL OR q.valid_until > now())
         AND q.difficulty <= s.max_difficulty::"Difficulty"
       ORDER BY q.id, length(s.path) DESC
    ),
    seen AS (
      SELECT question_id, count(*)::int AS seen_by, max(last_seen_at) AS last_seen_at
        FROM user_question_states
       WHERE user_id = ANY(${input.userIds}::uuid[])
       GROUP BY question_id
    ),
    counted AS (
      SELECT c.id, c.difficulty, c.weight, coalesce(s.seen_by, 0) AS seen_by, s.last_seen_at,
             count(*) OVER (
               PARTITION BY c.scope_topic, c.difficulty, s.question_id IS NULL
             ) AS in_topic
        FROM candidates c LEFT JOIN seen s ON s.question_id = c.id
    ),
    keyed AS (
      SELECT *, -ln(1 - random()) / (weight / in_topic) AS draw FROM counted
    ),
    ranked AS (
      SELECT *, row_number() OVER (
               PARTITION BY difficulty, seen_by = 0 ORDER BY seen_by, last_seen_at, draw
             ) AS place
        FROM keyed
    )
    SELECT id::text, difficulty::text AS difficulty, seen_by AS "seenBy" FROM ranked
     WHERE place <= ${input.count}
     ORDER BY seen_by, last_seen_at, draw`;
  return fillMix(rows, input.count).map((q) => q.id);
}
