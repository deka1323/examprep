import type { Database } from "@examprep/db";
import {
  difficultyQuotas,
  testBlueprintConfigSchema,
  type BlueprintSection,
} from "@examprep/shared";

const LEVELS = ["EASY", "MEDIUM", "HARD"] as const;
type Level = (typeof LEVELS)[number];

export interface Candidate {
  questionId: string;
  difficulty: Level;
  /** The syllabus topic the question falls under (the most specific match). */
  syllabusTopicId: string;
  weight: number;
}

export interface Shortfall {
  section: string;
  difficulty: Level;
  needed: number;
  available: number;
}

export class AssemblyError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "NO_SYLLABUS" | "INVALID_BLUEPRINT" | "SHORTFALL",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Small deterministic PRNG (mulberry32), seeded from a string: same seed, same test. */
export function seededRandom(seed: string): () => number {
  let state = 0;
  for (const char of seed) state = (Math.imul(31, state) + char.charCodeAt(0)) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks `count` candidates without replacement so that each syllabus topic is represented in
 * proportion to its weight (not to how many questions it happens to have): a candidate's chance
 * is its topic's weight divided by the number of candidates still left in that topic.
 */
export function pickWeighted(
  candidates: Candidate[],
  count: number,
  random: () => number,
): Candidate[] {
  const pool = [...candidates];
  const picked: Candidate[] = [];
  while (picked.length < count && pool.length > 0) {
    const perTopic = new Map<string, number>();
    for (const c of pool)
      perTopic.set(c.syllabusTopicId, (perTopic.get(c.syllabusTopicId) ?? 0) + 1);
    const weights = pool.map((c) => c.weight / perTopic.get(c.syllabusTopicId)!);
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = random() * total;
    let index = 0;
    for (; index < pool.length - 1; index++) {
      roll -= weights[index]!;
      if (roll <= 0) break;
    }
    picked.push(pool.splice(index, 1)[0]!);
  }
  return picked;
}

/** Published questions eligible for one section of a paper's test. */
export async function sectionCandidates(
  db: Database,
  input: {
    syllabusId: string;
    subjectId: string;
    examPaperId: string;
    avoidRecentDays: number;
    validAt: Date;
    exclude: string[];
  },
): Promise<Candidate[]> {
  const rows = await db.$queryRaw<
    Array<{ question_id: string; difficulty: Level; syllabus_topic_id: string; weight: number }>
  >`
    SELECT DISTINCT ON (q.id) q.id::text AS question_id, q.difficulty::text AS difficulty,
           st.id::text AS syllabus_topic_id, st.weight::float8 AS weight
      FROM syllabus_subjects ss
      JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
      JOIN topics root ON root.id = st.topic_id
      JOIN topics t ON t.id = root.id OR (st.include_descendants AND t.path LIKE root.path || '/%')
      JOIN question_topics qt ON qt.topic_id = t.id AND qt.is_primary
      JOIN questions q ON q.id = qt.question_id
     WHERE ss.syllabus_id = ${input.syllabusId}::uuid AND ss.subject_id = ${input.subjectId}::uuid
       AND q.status = 'PUBLISHED'
       AND q.difficulty <= st.max_difficulty
       AND (q.valid_until IS NULL OR q.valid_until > ${input.validAt})
       AND NOT (q.id::text = ANY(${input.exclude}))
       AND NOT EXISTS (
         SELECT 1 FROM test_questions tq JOIN tests t2 ON t2.id = tq.test_id
          WHERE tq.question_id = q.id AND t2.exam_paper_id = ${input.examPaperId}::uuid
            AND t2.created_at > now() - make_interval(days => ${input.avoidRecentDays}))
     ORDER BY q.id, length(root.path) DESC`;
  return rows.map((row) => ({
    questionId: row.question_id,
    difficulty: row.difficulty,
    syllabusTopicId: row.syllabus_topic_id,
    weight: row.weight,
  }));
}

/** Selects every section's questions to the blueprint, or reports exactly what is missing. */
export async function selectQuestions(
  db: Database,
  input: { blueprintId: string; seed: string; validAt: Date },
) {
  const blueprint = await db.testBlueprint.findUnique({
    where: { id: input.blueprintId },
    include: { syllabus: true },
  });
  if (!blueprint) throw new AssemblyError("NOT_FOUND", "blueprint not found");
  const parsed = testBlueprintConfigSchema.safeParse(blueprint.config);
  if (!parsed.success)
    throw new AssemblyError(
      "INVALID_BLUEPRINT",
      "blueprint config is invalid",
      parsed.error.issues,
    );
  const config = parsed.data;
  const random = seededRandom(input.seed);

  const used: string[] = [];
  const sections: Array<{ section: BlueprintSection; questions: Candidate[] }> = [];
  const shortfalls: Shortfall[] = [];
  for (const section of config.sections) {
    const candidates = await sectionCandidates(db, {
      syllabusId: blueprint.syllabusId,
      subjectId: section.subjectId,
      examPaperId: blueprint.examPaperId,
      avoidRecentDays: config.avoidRecentDays,
      validAt: input.validAt,
      exclude: used,
    });
    const quotas = difficultyQuotas(section.questionCount, config.difficultyMix);
    const chosen: Candidate[] = [];
    for (const level of LEVELS) {
      const pool = candidates.filter((c) => c.difficulty === level);
      if (pool.length < quotas[level]) {
        shortfalls.push({
          section: section.titleEn,
          difficulty: level,
          needed: quotas[level],
          available: pool.length,
        });
      }
      chosen.push(...pickWeighted(pool, quotas[level], random));
    }
    used.push(...chosen.map((c) => c.questionId));
    sections.push({ section, questions: chosen });
  }
  if (shortfalls.length) {
    throw new AssemblyError(
      "SHORTFALL",
      "not enough published questions for this blueprint",
      shortfalls,
    );
  }
  return { blueprint, config, sections };
}
