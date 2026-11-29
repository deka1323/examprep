import type { Database } from "@examprep/db";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";
import { DEFAULT_OPTIONS, suggestWeights, type PastQuestion } from "./weight-suggestion.ts";

const difficulty = z.enum(["EASY", "MEDIUM", "HARD"]);
const LEVELS = ["EASY", "MEDIUM", "HARD"] as const;

const patternPatch = z
  .object({
    totalQuestions: z.number().int().min(1).max(500).nullable().optional(),
    totalMarks: z.number().min(1).max(1000).nullable().optional(),
    durationMinutes: z.number().int().min(5).max(360).nullable().optional(),
    negativeMarkPerWrong: z.number().min(0).max(5).optional(),
    notes: z.string().max(4000).nullable().optional(),
  })
  .strict();

const structure = z
  .object({
    subjects: z
      .array(
        z
          .object({
            subjectId: z.uuid(),
            questionCount: z.number().int().min(1).max(500).nullable().default(null),
            marks: z.number().min(0).max(1000).nullable().default(null),
            weightagePct: z.number().min(0).max(100).nullable().default(null),
            titleEn: z.string().trim().min(2).max(120).nullable().default(null),
            titleAs: z.string().trim().min(1).max(120).nullable().default(null),
            topics: z
              .array(
                z
                  .object({
                    topicId: z.uuid(),
                    weight: z.number().min(0.01).max(100).default(1),
                    maxDifficulty: difficulty.default("HARD"),
                    includeDescendants: z.boolean().default(true),
                  })
                  .strict(),
              )
              .max(300),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

const syllabusInclude = {
  subjects: {
    orderBy: { sortOrder: "asc" as const },
    include: {
      subject: { select: { code: true, nameEn: true, nameAs: true } },
      topics: {
        include: { topic: { select: { path: true, nameEn: true, depth: true } } },
        orderBy: { topic: { path: "asc" as const } },
      },
    },
  },
};

async function draftOr409(db: Database, id: string) {
  const syllabus = await db.syllabus.findUnique({ where: { id } });
  if (!syllabus) return { error: { status: 404 as const, body: { error: "NOT_FOUND" } } };
  if (syllabus.status !== "DRAFT") {
    return {
      error: {
        status: 409 as const,
        body: {
          error: "NOT_DRAFT",
          message: "published syllabi are never edited: create a new version",
        },
      },
    };
  }
  return { syllabus };
}

/**
 * The official previous-year questions known for a paper, one topic each. The reference library
 * holds every question of an imported paper; a year it lacks falls back to the PYQ questions in
 * the bank (their primary topic), so a paper imported only as PYQs still counts.
 */
export async function pastQuestions(db: Database, examPaperId: string): Promise<PastQuestion[]> {
  const rows = await db.$queryRaw<
    Array<{
      year: number;
      path: string | null;
      name: string | null;
      subject_id: string | null;
      subject_name: string | null;
    }>
  >`
    WITH library AS (
      SELECT coalesce(r.year, c.year)::int AS year, r.topic_id
        FROM reference_questions r
        JOIN reference_collections c ON c.id = r.collection_id
       WHERE c.kind = 'OFFICIAL_PAPER'
         AND coalesce(r.exam_paper_id, c.exam_paper_id) = ${examPaperId}::uuid
         AND coalesce(r.year, c.year) IS NOT NULL
         AND NOT r.is_excluded
    ),
    bank AS (
      SELECT q.pyq_year::int AS year, qt.topic_id
        FROM questions q
        LEFT JOIN question_topics qt ON qt.question_id = q.id AND qt.is_primary
       WHERE q.origin = 'PYQ_OFFICIAL'
         AND q.pyq_exam_paper_id = ${examPaperId}::uuid
         AND q.pyq_year IS NOT NULL
         AND q.status <> 'RETIRED'
         AND q.pyq_year NOT IN (SELECT year FROM library)
    )
    SELECT p.year, t.path, t.name_en AS name, s.id::text AS subject_id, s.name_en AS subject_name
      FROM (SELECT * FROM library UNION ALL SELECT * FROM bank) p
      LEFT JOIN topics t ON t.id = p.topic_id
      LEFT JOIN subjects s ON s.id = t.subject_id`;
  return rows.map((row) => ({
    year: row.year,
    topic:
      row.path && row.subject_id
        ? {
            path: row.path,
            name: row.name ?? row.path,
            subjectId: row.subject_id,
            subjectName: row.subject_name ?? "",
          }
        : null,
  }));
}

async function suggestionFor(db: Database, syllabusId: string, suggestCounts: boolean) {
  const syllabus = await db.syllabus.findUnique({
    where: { id: syllabusId },
    include: syllabusInclude,
  });
  if (!syllabus) return null;
  const questions = await pastQuestions(db, syllabus.examPaperId);
  const suggestion = suggestWeights(
    syllabus.subjects.map((s) => ({
      subjectId: s.subjectId,
      name: s.titleEn ?? s.subject.nameEn,
      questionCount: s.questionCount,
      weightagePct: s.weightagePct === null ? null : Number(s.weightagePct),
      topics: s.topics.map((t) => ({
        topicId: t.topicId,
        path: t.topic.path,
        name: t.topic.nameEn,
        weight: Number(t.weight),
        includeDescendants: t.includeDescendants,
      })),
    })),
    syllabus.totalQuestions,
    questions,
    { ...DEFAULT_OPTIONS, suggestCounts },
  );
  return { syllabus, suggestion };
}

const suggestQuery = z.enum(["0", "1"]).default("1");

/** Problems that block publishing a syllabus version. */
export function publishProblems(syllabus: {
  totalQuestions: number | null;
  subjects: Array<{ questionCount: number | null; topics: unknown[]; subject: { nameEn: string } }>;
}): string[] {
  const problems: string[] = [];
  if (syllabus.subjects.length === 0) problems.push("add at least one subject");
  for (const subject of syllabus.subjects) {
    if (subject.topics.length === 0) problems.push(`${subject.subject.nameEn} has no topics`);
  }
  const counts = syllabus.subjects.map((subject) => subject.questionCount);
  if (syllabus.totalQuestions !== null && counts.every((count) => count !== null)) {
    const sum = counts.reduce<number>((total, count) => total + (count ?? 0), 0);
    if (sum !== syllabus.totalQuestions) {
      problems.push(
        `subject question counts add up to ${sum}, the paper has ${syllabus.totalQuestions}`,
      );
    }
  }
  return problems;
}

/**
 * Versioned syllabi per exam paper: the paper's pattern, its subjects ("subject syllabus") and
 * the topics each covers, with weight and difficulty ceiling. Drafts are edited; publishing
 * archives the previous version, so what students practise never changes under them.
 */
export function registerSyllabus(app: AdminApp, { db }: AdminDeps) {
  app.get("/papers/:id/syllabi", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const syllabi = await db.syllabus.findMany({
      where: { examPaperId: id.data },
      orderBy: { version: "desc" },
      include: { _count: { select: { subjects: true } } },
    });
    return c.json(
      syllabi.map((s) => ({
        ...s,
        totalMarks: s.totalMarks === null ? null : Number(s.totalMarks),
        negativeMarkPerWrong: Number(s.negativeMarkPerWrong),
      })),
    );
  });

  /**
   * One row per exam paper for the Syllabus page's table: the paper, its live syllabus, any
   * draft waiting, how many published questions the live syllabus's topics hold (within its
   * difficulty ceilings), how many of them are real past-paper questions, and the next exam.
   */
  app.get("/syllabus-overview", async (c) => {
    const [papers, bank, nextExams] = await Promise.all([
      db.examPaper.findMany({
        orderBy: [{ exam: { sortOrder: "asc" } }, { sortOrder: "asc" }],
        include: {
          exam: {
            select: {
              id: true,
              code: true,
              nameEn: true,
              isActive: true,
              category: true,
              body: { select: { code: true } },
            },
          },
          syllabi: {
            where: { status: { in: ["PUBLISHED", "DRAFT"] } },
            include: { _count: { select: { subjects: true } } },
          },
          _count: { select: { syllabi: true, pyqQuestions: { where: { status: "PUBLISHED" } } } },
        },
      }),
      db.$queryRaw<Array<{ exam_paper_id: string; questions: number }>>`
        WITH live AS (
          SELECT ss.syllabus_id, s.exam_paper_id, t.path, st.max_difficulty::text AS ceiling,
                 st.include_descendants
            FROM syllabi s
            JOIN syllabus_subjects ss ON ss.syllabus_id = s.id
            JOIN syllabus_topics st ON st.syllabus_subject_id = ss.id
            JOIN topics t ON t.id = st.topic_id
           WHERE s.status = 'PUBLISHED')
        SELECT live.exam_paper_id::text, count(DISTINCT q.id)::int AS questions
          FROM live
          JOIN topics covered ON covered.path = live.path
                              OR (live.include_descendants AND covered.path LIKE live.path || '/%')
          JOIN question_topics qt ON qt.topic_id = covered.id AND qt.is_primary
          JOIN questions q ON q.id = qt.question_id AND q.status = 'PUBLISHED'
         WHERE array_position(ARRAY['EASY','MEDIUM','HARD'], q.difficulty::text)
               <= array_position(ARRAY['EASY','MEDIUM','HARD'], live.ceiling)
         GROUP BY live.exam_paper_id`,
      db.examEvent.findMany({
        where: {
          type: "EXAM",
          startsAt: { gt: new Date() },
          cycle: { status: { notIn: ["COMPLETED", "CANCELLED"] } },
        },
        orderBy: { startsAt: "asc" },
        select: {
          startsAt: true,
          isTentative: true,
          examPaperId: true,
          cycle: { select: { examId: true } },
        },
      }),
    ]);
    const bankOf = new Map(bank.map((row) => [row.exam_paper_id, row.questions]));
    const syllabusSummary = (s: (typeof papers)[number]["syllabi"][number] | undefined) =>
      s
        ? {
            id: s.id,
            version: s.version,
            totalQuestions: s.totalQuestions,
            totalMarks: s.totalMarks === null ? null : Number(s.totalMarks),
            durationMinutes: s.durationMinutes,
            negativeMarkPerWrong: Number(s.negativeMarkPerWrong),
            subjects: s._count.subjects,
            publishedAt: s.publishedAt,
            updatedAt: s.updatedAt,
          }
        : null;
    return c.json(
      papers.map((paper) => {
        const next = nextExams.find(
          (event) =>
            event.cycle.examId === paper.examId &&
            (event.examPaperId === null || event.examPaperId === paper.id),
        );
        return {
          paperId: paper.id,
          paperCode: paper.code,
          paperName: paper.nameEn,
          qualificationLevel: paper.qualificationLevel,
          paperActive: paper.isActive,
          exam: {
            id: paper.exam.id,
            code: paper.exam.code,
            nameEn: paper.exam.nameEn,
            isActive: paper.exam.isActive,
            category: paper.exam.category,
            body: paper.exam.body.code,
          },
          live: syllabusSummary(paper.syllabi.find((s) => s.status === "PUBLISHED")),
          draft: syllabusSummary(paper.syllabi.find((s) => s.status === "DRAFT")),
          versions: paper._count.syllabi,
          bankQuestions: bankOf.get(paper.id) ?? 0,
          pyqQuestions: paper._count.pyqQuestions,
          nextExam: next ? { startsAt: next.startsAt, isTentative: next.isTentative } : null,
        };
      }),
    );
  });

  app.get("/syllabi/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const syllabus = await db.syllabus.findUnique({
      where: { id: id.data },
      include: {
        ...syllabusInclude,
        examPaper: {
          select: { code: true, nameEn: true, exam: { select: { code: true, nameEn: true } } },
        },
      },
    });
    if (!syllabus) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({
      ...syllabus,
      totalMarks: syllabus.totalMarks === null ? null : Number(syllabus.totalMarks),
      negativeMarkPerWrong: Number(syllabus.negativeMarkPerWrong),
      subjects: syllabus.subjects.map((s) => ({
        ...s,
        marks: s.marks === null ? null : Number(s.marks),
        weightagePct: s.weightagePct === null ? null : Number(s.weightagePct),
        topics: s.topics.map((t) => ({ ...t, weight: Number(t.weight) })),
      })),
      problems: publishProblems(syllabus),
    });
  });

  app.post("/papers/:id/syllabi", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ copyFromId: z.uuid().optional() }).strict());
    if (!body.ok) return body.response;
    const paper = await db.examPaper.findUnique({ where: { id: id.data } });
    if (!paper) return c.json({ error: "NOT_FOUND" }, 404);
    const source = body.data.copyFromId
      ? await db.syllabus.findFirst({
          where: { id: body.data.copyFromId, examPaperId: id.data },
          include: syllabusInclude,
        })
      : null;
    if (body.data.copyFromId && !source)
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "copyFromId", message: "unknown syllabus for this paper" }],
        },
        400,
      );
    const latest = await db.syllabus.aggregate({
      where: { examPaperId: id.data },
      _max: { version: true },
    });
    const created = await db.$transaction(async (tx) => {
      const syllabus = await tx.syllabus.create({
        data: {
          examPaperId: id.data,
          version: (latest._max.version ?? 0) + 1,
          ...(source
            ? {
                totalQuestions: source.totalQuestions,
                totalMarks: source.totalMarks,
                durationMinutes: source.durationMinutes,
                negativeMarkPerWrong: source.negativeMarkPerWrong,
                notes: source.notes,
                subjects: {
                  create: source.subjects.map((s) => ({
                    subjectId: s.subjectId,
                    questionCount: s.questionCount,
                    marks: s.marks,
                    weightagePct: s.weightagePct,
                    titleEn: s.titleEn,
                    titleAs: s.titleAs,
                    sortOrder: s.sortOrder,
                    topics: {
                      create: s.topics.map((t) => ({
                        topicId: t.topicId,
                        weight: t.weight,
                        maxDifficulty: t.maxDifficulty,
                        includeDescendants: t.includeDescendants,
                      })),
                    },
                  })),
                },
              }
            : {}),
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.create",
        entity: "syllabi",
        entityId: syllabus.id,
        after: { version: syllabus.version, copiedFrom: source?.id ?? null },
      });
      return syllabus;
    });
    return c.json(created, 201);
  });

  app.patch("/syllabi/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, patternPatch);
    if (!body.ok) return body.response;
    const found = await draftOr409(db, id.data);
    if (found.error) return c.json(found.error.body, found.error.status);
    const updated = await db.$transaction(async (tx) => {
      const syllabus = await tx.syllabus.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.update",
        entity: "syllabi",
        entityId: id.data,
        after: body.data,
      });
      return syllabus;
    });
    return c.json({
      ...updated,
      totalMarks: updated.totalMarks === null ? null : Number(updated.totalMarks),
      negativeMarkPerWrong: Number(updated.negativeMarkPerWrong),
    });
  });

  app.put("/syllabi/:id/structure", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, structure);
    if (!body.ok) return body.response;
    const found = await draftOr409(db, id.data);
    if (found.error) return c.json(found.error.body, found.error.status);

    // Every topic must belong to the subject it is listed under, and appear once per subject.
    const topicIds = body.data.subjects.flatMap((s) => s.topics.map((t) => t.topicId));
    const topics = await db.topic.findMany({
      where: { id: { in: topicIds } },
      select: { id: true, subjectId: true },
    });
    const subjectOf = new Map(topics.map((t) => [t.id, t.subjectId]));
    const issues: Array<{ path: string; message: string }> = [];
    const subjectIds = body.data.subjects.map((s) => s.subjectId);
    if (new Set(subjectIds).size !== subjectIds.length)
      issues.push({ path: "subjects", message: "a subject is listed twice" });
    body.data.subjects.forEach((subject, si) => {
      const seen = new Set<string>();
      subject.topics.forEach((topic, ti) => {
        if (subjectOf.get(topic.topicId) !== subject.subjectId) {
          issues.push({
            path: `subjects.${si}.topics.${ti}`,
            message: "topic is not part of this subject",
          });
        }
        if (seen.has(topic.topicId))
          issues.push({ path: `subjects.${si}.topics.${ti}`, message: "topic listed twice" });
        seen.add(topic.topicId);
      });
    });
    if (issues.length) return c.json({ error: "VALIDATION", issues }, 400);

    await db.$transaction(async (tx) => {
      await tx.syllabusSubject.deleteMany({ where: { syllabusId: id.data } });
      for (const [index, subject] of body.data.subjects.entries()) {
        await tx.syllabusSubject.create({
          data: {
            syllabusId: id.data,
            subjectId: subject.subjectId,
            questionCount: subject.questionCount,
            marks: subject.marks,
            weightagePct: subject.weightagePct,
            titleEn: subject.titleEn,
            titleAs: subject.titleAs,
            sortOrder: index,
            topics: { create: subject.topics },
          },
        });
      }
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.structure",
        entity: "syllabi",
        entityId: id.data,
        after: body.data,
      });
    });
    return c.json({ ok: true });
  });

  app.post("/syllabi/:id/publish", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const syllabus = await db.syllabus.findUnique({
      where: { id: id.data },
      include: syllabusInclude,
    });
    if (!syllabus) return c.json({ error: "NOT_FOUND" }, 404);
    if (syllabus.status !== "DRAFT")
      return c.json({ error: "NOT_DRAFT", message: `syllabus is ${syllabus.status}` }, 409);
    const problems = publishProblems(syllabus);
    if (problems.length)
      return c.json(
        { error: "NOT_READY", message: "fix these before publishing", details: problems },
        422,
      );
    await db.$transaction(async (tx) => {
      await tx.syllabus.updateMany({
        where: { examPaperId: syllabus.examPaperId, status: "PUBLISHED" },
        data: { status: "ARCHIVED" },
      });
      await tx.syllabus.update({
        where: { id: id.data },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
      await tx.outboxEvent.create({
        data: {
          type: "syllabus.published",
          aggregateId: id.data,
          payload: { syllabusId: id.data, examPaperId: syllabus.examPaperId },
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.publish",
        entity: "syllabi",
        entityId: id.data,
        after: { version: syllabus.version },
      });
    });
    return c.json({ ok: true });
  });

  /**
   * What the imported previous-year papers say this syllabus's weights should be: per subject
   * and topic, the counts per year, the current and suggested values, and what is significant.
   * Changes nothing.
   */
  app.get("/syllabi/:id/suggestion", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const counts = suggestQuery.safeParse(c.req.query("counts"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    if (!counts.success)
      return c.json({ error: "VALIDATION", issues: [{ path: "counts", message: "0 or 1" }] }, 400);
    const found = await suggestionFor(db, id.data, counts.data === "1");
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(found.suggestion);
  });

  /**
   * Writes the suggestion into a draft for a person to check and publish: into this syllabus
   * when it is a draft, else into a new version copied from it. Never publishes.
   */
  app.post("/syllabi/:id/suggestion/apply", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ suggestCounts: z.boolean().default(true) }).strict());
    if (!body.ok) return body.response;
    const found = await suggestionFor(db, id.data, body.data.suggestCounts);
    if (!found) return c.json({ error: "NOT_FOUND" }, 404);
    const { syllabus: source, suggestion } = found;
    if (suggestion.counted === 0)
      return c.json(
        { error: "NO_DATA", message: "no imported previous-year question falls in this syllabus" },
        409,
      );
    if (source.status !== "DRAFT") {
      const draft = await db.syllabus.findFirst({
        where: { examPaperId: source.examPaperId, status: "DRAFT" },
      });
      if (draft)
        return c.json(
          {
            error: "DRAFT_EXISTS",
            message: `v${draft.version} is already a draft: open it and apply the suggestion there`,
            draftId: draft.id,
          },
          409,
        );
    }
    const years = suggestion.years.map((y) => `${y.year} (${y.questions})`).join(", ");
    const note =
      `Weights suggested from previous-year papers ${years} on ` +
      `${new Date().toISOString().slice(0, 10)}; check before publishing.`;

    const target = await db.$transaction(async (tx) => {
      let targetId = source.id;
      let version = source.version;
      if (source.status !== "DRAFT") {
        const latest = await tx.syllabus.aggregate({
          where: { examPaperId: source.examPaperId },
          _max: { version: true },
        });
        const created = await tx.syllabus.create({
          data: {
            examPaperId: source.examPaperId,
            cycleId: source.cycleId,
            version: (latest._max.version ?? 0) + 1,
            totalQuestions: source.totalQuestions,
            totalMarks: source.totalMarks,
            durationMinutes: source.durationMinutes,
            negativeMarkPerWrong: source.negativeMarkPerWrong,
            sourceDocumentId: source.sourceDocumentId,
            notes: source.notes,
            subjects: {
              create: source.subjects.map((s) => ({
                subjectId: s.subjectId,
                questionCount: s.questionCount,
                marks: s.marks,
                weightagePct: s.weightagePct,
                titleEn: s.titleEn,
                titleAs: s.titleAs,
                sortOrder: s.sortOrder,
                topics: {
                  create: s.topics.map((t) => ({
                    topicId: t.topicId,
                    weight: t.weight,
                    maxDifficulty: t.maxDifficulty,
                    includeDescendants: t.includeDescendants,
                  })),
                },
              })),
            },
          },
        });
        targetId = created.id;
        version = created.version;
      }
      const rows = await tx.syllabusSubject.findMany({
        where: { syllabusId: targetId },
        include: { topics: true },
      });
      for (const subject of suggestion.subjects) {
        const row = rows.find((r) => r.subjectId === subject.subjectId);
        if (!row) continue;
        await tx.syllabusSubject.update({
          where: { id: row.id },
          data: { weightagePct: subject.suggestedPct, questionCount: subject.suggestedCount },
        });
        if (!subject.hasData) continue;
        for (const topic of subject.topics) {
          const topicRow = row.topics.find((t) => t.topicId === topic.topicId);
          if (topicRow)
            await tx.syllabusTopic.update({
              where: { id: topicRow.id },
              data: { weight: topic.suggestedWeight },
            });
        }
      }
      await tx.syllabus.update({
        where: { id: targetId },
        data: { notes: source.notes ? `${source.notes}\n\n${note}` : note },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.suggest_weights",
        entity: "syllabi",
        entityId: targetId,
        after: {
          fromSyllabusId: source.id,
          years: suggestion.years,
          countsMode: suggestion.countsMode,
          significantChanges: suggestion.significantChanges,
        },
      });
      return { id: targetId, version };
    });
    return c.json(
      { ...target, created: target.id !== source.id },
      target.id === source.id ? 200 : 201,
    );
  });

  const targetsBody = z
    .object({
      counts: z
        .object({
          EASY: z.number().int().min(0).max(10_000),
          MEDIUM: z.number().int().min(0).max(10_000),
          HARD: z.number().int().min(0).max(10_000),
        })
        .strict(),
      priority: z.number().int().min(0).max(100).default(50),
      /** "paper": targets for this paper only; "all": shared by every paper using the topic. */
      scope: z.enum(["paper", "all"]).default("all"),
    })
    .strict();

  /** One step from "this exam matters" to "fill its bank": a target per syllabus topic. */
  app.post("/syllabi/:id/targets", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, targetsBody);
    if (!body.ok) return body.response;
    const syllabus = await db.syllabus.findUnique({
      where: { id: id.data },
      include: { subjects: { include: { topics: true } } },
    });
    if (!syllabus) return c.json({ error: "NOT_FOUND" }, 404);
    const examPaperId = body.data.scope === "paper" ? syllabus.examPaperId : null;
    let saved = 0;
    await db.$transaction(async (tx) => {
      for (const topic of syllabus.subjects.flatMap((s) => s.topics)) {
        for (const level of LEVELS) {
          if (LEVELS.indexOf(level) > LEVELS.indexOf(topic.maxDifficulty)) continue;
          const targetCount = body.data.counts[level];
          if (targetCount === 0) continue;
          const existing = await tx.generationTarget.findFirst({
            where: { topicId: topic.topicId, examPaperId, difficulty: level },
          });
          const values = {
            targetCount: Math.max(targetCount, existing?.targetCount ?? 0),
            priority: body.data.priority,
            isEnabled: true,
          };
          if (existing)
            await tx.generationTarget.update({ where: { id: existing.id }, data: values });
          else
            await tx.generationTarget.create({
              data: { topicId: topic.topicId, examPaperId, difficulty: level, ...values },
            });
          saved += 1;
        }
      }
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "syllabus.targets",
        entity: "syllabi",
        entityId: id.data,
        after: { ...body.data, saved },
      });
    });
    return c.json({ saved });
  });
}
