import { testBlueprintConfigSchema, type TestBlueprintConfig } from "@examprep/shared";
import { z } from "zod";

import {
  AssemblyError,
  pickWeighted,
  sectionCandidates,
  seededRandom,
  selectQuestions,
} from "./assembly.ts";
import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const uuid = z.uuid();
const iso = z.iso.datetime({ offset: true });

/**
 * Mock tests: blueprints per paper (sections, marking, difficulty mix), one-click assembly from
 * the question bank, per-question swaps, scheduling into a window, and test series.
 */
export function registerTests(app: AdminApp, { db }: AdminDeps) {
  // ---- Blueprints ----------------------------------------------------------------------------
  app.get("/papers/:id/blueprints", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const blueprints = await db.testBlueprint.findMany({
      where: { examPaperId: id.data },
      orderBy: { createdAt: "desc" },
      include: {
        syllabus: { select: { version: true, status: true } },
        _count: { select: { tests: true } },
      },
    });
    return c.json(blueprints);
  });

  /** A starting blueprint from the paper's published syllabus (not saved). */
  app.get("/papers/:id/blueprint-suggestion", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: id.data, status: "PUBLISHED" },
      include: { subjects: { orderBy: { sortOrder: "asc" }, include: { subject: true } } },
    });
    if (!syllabus)
      return c.json(
        { error: "NO_SYLLABUS", message: "publish a syllabus for this paper first" },
        422,
      );
    const negative = Number(syllabus.negativeMarkPerWrong);
    const config: TestBlueprintConfig = {
      sections: syllabus.subjects.map((s) => {
        const count = s.questionCount ?? 10;
        const marks = s.marks !== null && s.questionCount ? Number(s.marks) / s.questionCount : 1;
        return {
          subjectId: s.subjectId,
          titleEn: s.titleEn ?? s.subject.nameEn,
          titleAs: s.titleAs ?? s.subject.nameAs,
          questionCount: count,
          marksPerQuestion: Math.round(marks * 100) / 100,
          negativeMark: negative,
        };
      }),
      durationMinutes: syllabus.durationMinutes ?? 60,
      difficultyMix: { EASY: 40, MEDIUM: 40, HARD: 20 },
      avoidRecentDays: 90,
    };
    return c.json(config);
  });

  const blueprintBody = z
    .object({ examPaperId: uuid, name: z.string().trim().min(2).max(120), config: z.unknown() })
    .strict();

  app.post("/blueprints", async (c) => {
    const body = await readBody(c, blueprintBody);
    if (!body.ok) return body.response;
    const config = testBlueprintConfigSchema.safeParse(body.data.config);
    if (!config.success) {
      return c.json(
        {
          error: "VALIDATION",
          issues: config.error.issues.map((i) => ({
            path: `config.${i.path.join(".")}`,
            message: i.message,
          })),
        },
        400,
      );
    }
    const syllabus = await db.syllabus.findFirst({
      where: { examPaperId: body.data.examPaperId, status: "PUBLISHED" },
      include: { subjects: { select: { subjectId: true } } },
    });
    if (!syllabus)
      return c.json(
        { error: "NO_SYLLABUS", message: "publish a syllabus for this paper first" },
        422,
      );
    const inSyllabus = new Set(syllabus.subjects.map((s) => s.subjectId));
    const outside = config.data.sections
      .filter((s) => !inSyllabus.has(s.subjectId))
      .map((s) => s.titleEn);
    if (outside.length)
      return c.json(
        {
          error: "VALIDATION",
          issues: [
            { path: "config.sections", message: `not in the syllabus: ${outside.join(", ")}` },
          ],
        },
        400,
      );
    const blueprint = await db.$transaction(async (tx) => {
      const created = await tx.testBlueprint.create({
        data: {
          examPaperId: body.data.examPaperId,
          syllabusId: syllabus.id,
          name: body.data.name,
          config: config.data as object,
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "blueprint.create",
        entity: "test_blueprints",
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return c.json(blueprint, 201);
  });

  // ---- Assembly -------------------------------------------------------------------------------
  const assembleBody = z
    .object({
      titleEn: z.string().trim().min(2).max(200),
      titleAs: z.string().trim().min(1).max(200).nullable().default(null),
      kind: z.enum(["FULL_MOCK", "SECTIONAL", "MINI_MOCK"]).default("FULL_MOCK"),
      seriesId: uuid.nullable().default(null),
      isFree: z.boolean().default(false),
      seed: z.string().max(100).optional(),
    })
    .strict();

  app.post("/blueprints/:id/assemble", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, assembleBody);
    if (!body.ok) return body.response;
    const seed = body.data.seed ?? `${id.data}:${Date.now()}`;
    try {
      const { blueprint, config, sections } = await selectQuestions(db, {
        blueprintId: id.data,
        seed,
        validAt: new Date(),
      });
      const totalMarks = config.sections.reduce(
        (sum, s) => sum + s.questionCount * s.marksPerQuestion,
        0,
      );
      const test = await db.$transaction(async (tx) => {
        const created = await tx.test.create({
          data: {
            examPaperId: blueprint.examPaperId,
            blueprintId: blueprint.id,
            seriesId: body.data.seriesId,
            kind: body.data.kind,
            titleEn: body.data.titleEn,
            titleAs: body.data.titleAs,
            durationMinutes: config.durationMinutes,
            totalMarks,
            isFree: body.data.isFree,
          },
        });
        let position = 0;
        for (const [index, { section, questions }] of sections.entries()) {
          const row = await tx.testSection.create({
            data: {
              testId: created.id,
              subjectId: section.subjectId,
              titleEn: section.titleEn,
              titleAs: section.titleAs,
              position: index,
              questionCount: questions.length,
              marksPerQuestion: section.marksPerQuestion,
              negativeMark: section.negativeMark,
            },
          });
          for (const question of questions) {
            await tx.testQuestion.create({
              data: {
                testId: created.id,
                position: position++,
                sectionId: row.id,
                questionId: question.questionId,
              },
            });
          }
        }
        await audit(tx, {
          actorId: c.get("staff").id,
          action: "test.assemble",
          entity: "tests",
          entityId: created.id,
          after: { blueprintId: blueprint.id, seed, questions: position },
        });
        return created;
      });
      return c.json({ id: test.id, seed }, 201);
    } catch (error) {
      if (error instanceof AssemblyError) {
        const status = {
          NOT_FOUND: 404,
          NO_SYLLABUS: 422,
          INVALID_BLUEPRINT: 422,
          SHORTFALL: 422,
        } as const;
        return c.json(
          { error: error.code, message: error.message, details: error.details },
          status[error.code],
        );
      }
      throw error;
    }
  });

  // ---- Tests ----------------------------------------------------------------------------------
  app.get("/papers/:id/tests", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const tests = await db.test.findMany({
      where: { examPaperId: id.data },
      orderBy: { createdAt: "desc" },
      include: { series: { select: { titleEn: true } }, _count: { select: { questions: true } } },
    });
    return c.json(tests.map((t) => ({ ...t, totalMarks: Number(t.totalMarks) })));
  });

  app.get("/tests/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const test = await db.test.findUnique({
      where: { id: id.data },
      include: {
        sections: { orderBy: { position: "asc" } },
        questions: {
          orderBy: { position: "asc" },
          include: {
            question: {
              select: {
                id: true,
                number: true,
                difficulty: true,
                origin: true,
                pyqYear: true,
                translations: { where: { language: "EN" }, select: { stem: true } },
                topics: {
                  where: { isPrimary: true },
                  select: { topic: { select: { path: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!test) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({
      ...test,
      totalMarks: Number(test.totalMarks),
      sections: test.sections.map((s) => ({
        ...s,
        marksPerQuestion: Number(s.marksPerQuestion),
        negativeMark: Number(s.negativeMark),
      })),
      questions: test.questions.map((q) => ({
        position: q.position,
        sectionId: q.sectionId,
        questionId: q.questionId,
        number: q.question.number,
        difficulty: q.question.difficulty,
        pyqYear: q.question.origin === "PYQ_OFFICIAL" ? q.question.pyqYear : null,
        stem: q.question.translations[0]?.stem ?? "",
        topic: q.question.topics[0]?.topic.path ?? null,
      })),
    });
  });

  /** Replaces one question with another eligible one of the same difficulty and section. */
  app.post("/tests/:id/swap", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ position: z.number().int().min(0) }).strict());
    if (!body.ok) return body.response;
    const test = await db.test.findUnique({
      where: { id: id.data },
      include: {
        blueprint: true,
        questions: { include: { section: true, question: { select: { difficulty: true } } } },
      },
    });
    if (!test) return c.json({ error: "NOT_FOUND" }, 404);
    if (test.status !== "DRAFT")
      return c.json({ error: "NOT_DRAFT", message: "only draft tests can be changed" }, 409);
    if (!test.blueprint)
      return c.json(
        { error: "NO_BLUEPRINT", message: "this test was not assembled from a blueprint" },
        422,
      );
    const slot = test.questions.find((q) => q.position === body.data.position);
    if (!slot || !slot.section.subjectId)
      return c.json({ error: "NOT_FOUND", message: "no question at that position" }, 404);
    const config = testBlueprintConfigSchema.parse(test.blueprint.config);
    const candidates = (
      await sectionCandidates(db, {
        syllabusId: test.blueprint.syllabusId,
        subjectId: slot.section.subjectId,
        examPaperId: test.examPaperId,
        avoidRecentDays: config.avoidRecentDays,
        validAt: test.opensAt ?? new Date(),
        exclude: test.questions.map((q) => q.questionId),
      })
    ).filter((candidate) => candidate.difficulty === slot.question.difficulty);
    const [replacement] = pickWeighted(
      candidates,
      1,
      seededRandom(`${id.data}:${body.data.position}:${Date.now()}`),
    );
    if (!replacement)
      return c.json(
        {
          error: "NO_ALTERNATIVE",
          message: `no other ${slot.question.difficulty.toLowerCase()} question is available for this section`,
        },
        422,
      );
    await db.$transaction(async (tx) => {
      await tx.testQuestion.update({
        where: { testId_position: { testId: id.data, position: body.data.position } },
        data: { questionId: replacement.questionId },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "test.swap",
        entity: "tests",
        entityId: id.data,
        before: { position: body.data.position, questionId: slot.questionId },
        after: { questionId: replacement.questionId },
      });
    });
    return c.json({ questionId: replacement.questionId });
  });

  const testPatch = z
    .object({
      titleEn: z.string().trim().min(2).max(200).optional(),
      titleAs: z.string().trim().min(1).max(200).nullable().optional(),
      instructionsEn: z.string().max(4000).nullable().optional(),
      instructionsAs: z.string().max(4000).nullable().optional(),
      isFree: z.boolean().optional(),
      seriesId: uuid.nullable().optional(),
      opensAt: iso.nullable().optional(),
      closesAt: iso.nullable().optional(),
      resultsAt: iso.nullable().optional(),
      status: z.enum(["DRAFT", "SCHEDULED"]).optional(),
    })
    .strict();

  app.patch("/tests/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, testPatch);
    if (!body.ok) return body.response;
    const before = await db.test.findUnique({
      where: { id: id.data },
      include: { _count: { select: { questions: true } } },
    });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    if (before.status !== "DRAFT" && before.status !== "SCHEDULED") {
      return c.json(
        {
          error: "LOCKED",
          message: `a ${before.status.toLowerCase()} test can no longer be changed`,
        },
        409,
      );
    }
    const date = (value: string | null | undefined, fallback: Date | null) =>
      value === undefined ? fallback : value === null ? null : new Date(value);
    const opensAt = date(body.data.opensAt, before.opensAt);
    const closesAt = date(body.data.closesAt, before.closesAt);
    const resultsAt = date(body.data.resultsAt, before.resultsAt);
    const status = body.data.status ?? before.status;
    if (status === "SCHEDULED") {
      const problems: string[] = [];
      if (!opensAt || !closesAt) problems.push("set when the test opens and closes");
      else {
        if (opensAt <= new Date()) problems.push("the opening time must be in the future");
        if (closesAt.getTime() - opensAt.getTime() < before.durationMinutes * 60_000)
          problems.push("the window must be at least as long as the test");
      }
      if (resultsAt && closesAt && resultsAt < closesAt)
        problems.push("results cannot come before the window closes");
      if (before._count.questions === 0) problems.push("the test has no questions");
      if (problems.length)
        return c.json(
          { error: "NOT_READY", message: "cannot schedule yet", details: problems },
          422,
        );
    }
    const { opensAt: _o, closesAt: _c, resultsAt: _r, ...fields } = body.data;
    const updated = await db.$transaction(async (tx) => {
      const test = await tx.test.update({
        where: { id: id.data },
        data: { ...fields, opensAt, closesAt, resultsAt },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action:
          status === "SCHEDULED" && before.status === "DRAFT" ? "test.schedule" : "test.update",
        entity: "tests",
        entityId: id.data,
        before: { status: before.status, opensAt: before.opensAt, closesAt: before.closesAt },
        after: body.data,
      });
      return test;
    });
    return c.json({ ...updated, totalMarks: Number(updated.totalMarks) });
  });

  app.delete("/tests/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const test = await db.test.findUnique({
      where: { id: id.data },
      select: { status: true, titleEn: true },
    });
    if (!test) return c.json({ error: "NOT_FOUND" }, 404);
    if (test.status !== "DRAFT")
      return c.json({ error: "NOT_DRAFT", message: "only draft tests can be deleted" }, 409);
    await db.$transaction(async (tx) => {
      await tx.test.delete({ where: { id: id.data } });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "test.delete",
        entity: "tests",
        entityId: id.data,
        before: test,
      });
    });
    return c.body(null, 204);
  });

  // ---- Test series ----------------------------------------------------------------------------
  app.get("/papers/:id/test-series", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(
      await db.testSeries.findMany({
        where: { examPaperId: id.data },
        orderBy: { sortOrder: "asc" },
        include: { _count: { select: { tests: true } } },
      }),
    );
  });

  app.post("/test-series", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          examPaperId: uuid,
          slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
          titleEn: z.string().trim().min(2).max(200),
          titleAs: z.string().trim().min(1).max(200).nullable().default(null),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    try {
      const series = await db.$transaction(async (tx) => {
        const created = await tx.testSeries.create({ data: body.data });
        await audit(tx, {
          actorId: c.get("staff").id,
          action: "test_series.create",
          entity: "test_series",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(series, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "CONFLICT", message: "that slug is taken" }, 409);
      throw error;
    }
  });
}
