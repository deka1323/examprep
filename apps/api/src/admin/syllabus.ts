import type { Database } from "@examprep/db";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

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
