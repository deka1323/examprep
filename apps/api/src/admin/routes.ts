import type { Database } from "@examprep/db";
import { Hono } from "hono";
import { z } from "zod";

import type { Auth } from "../auth.ts";
import type { Redis } from "../redis.ts";
import { audit } from "./audit.ts";
import { BULK_BATCH_SIZE, bulkReview } from "./bulk-review.ts";
import type { PlayApi } from "../billing/play.ts";
import type { Logger } from "../logger.ts";
import { registerBilling } from "./billing.ts";
import { registerAdsAdmin } from "./ads.ts";
import { registerOtaAdmin } from "./ota.ts";
import { registerReleasesAdmin } from "./releases.ts";
import type { ReleaseCache } from "../releases.ts";
import { registerPayments } from "./payments.ts";
import { registerCoupons } from "./coupons.ts";
import { registerCreators } from "./creators.ts";
import type { DataKey } from "../billing/secrets.ts";
import { registerEngineBudget } from "./engine-budget.ts";
import { registerEngineJobs } from "./engine-jobs.ts";
import { registerContent } from "./content.ts";
import type { AdminEnv } from "./context.ts";
import { registerFacts } from "./facts.ts";
import { isUniqueViolation, readBody } from "./http.ts";
import { registerPet } from "./pet.ts";
import { promoteDraft, PromoteError, REVIEWABLE_STATUSES } from "./promote.ts";
import { registerProposals } from "./proposals.ts";
import { registerNotes } from "./notes.ts";
import { registerPyq } from "./pyq.ts";
import { registerQuestions } from "./questions.ts";
import { registerReferences } from "./references.ts";
import { registerSources } from "./sources.ts";
import { registerSyllabus } from "./syllabus.ts";
import { registerTests } from "./tests.ts";

interface AdminDeps {
  db: Database;
  auth: Auth;
  redis: Redis;
  play: PlayApi;
  logger: Logger;
  /** Encrypts and decrypts creators' bank and PAN details. */
  key: DataKey;
  /** Creator portal origin, for invite links (null when the portal isn't set up). */
  creatorUrl: string | null;
  /** Base of creators' public links. */
  linkBase: string;
  /** This process's copy of app_releases, dropped after a change (absent in tests). */
  releases?: ReleaseCache;
}

const uuid = z.uuid();
const optionalText = z.string().trim().min(1).max(500).nullable().optional();
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase words joined by hyphens");

/**
 * Staff-only API for the admin panel, mounted at /admin/v1. Every request must carry a staff
 * session (cookie from /api/auth sign-in); every change is written to the audit log in the same
 * transaction.
 */
export function createAdminRouter({
  db,
  auth,
  redis,
  play,
  logger,
  key,
  creatorUrl,
  linkBase,
  releases,
}: AdminDeps) {
  const app = new Hono<AdminEnv>();

  app.use(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "UNAUTHENTICATED" }, 401);
    const user = session.user as typeof session.user & {
      kind?: string;
      role?: string | null;
      banned?: boolean;
    };
    if (user.kind !== "STAFF" || user.banned) return c.json({ error: "FORBIDDEN" }, 403);
    c.set("staff", { id: user.id, email: user.email, role: user.role ?? null });
    await next();
  });

  app.get("/me", (c) => c.json(c.get("staff")));

  // ---- Dashboard ------------------------------------------------------------------------------
  app.get("/overview", async (c) => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [questions, drafts, openReports, runs, exams, topics, cost, contentDrafts] =
      await Promise.all([
        db.question.groupBy({ by: ["status"], _count: true }),
        db.questionDraft.groupBy({ by: ["status"], _count: true }),
        db.questionReport.count({ where: { status: "OPEN" } }),
        db.pipelineRun.groupBy({
          by: ["status"],
          _count: true,
          where: { createdAt: { gte: since } },
        }),
        db.exam.count({ where: { isActive: true } }),
        db.topic.count({ where: { isActive: true } }),
        db.llmUsage.aggregate({ _sum: { costUsd: true }, where: { createdAt: { gte: since } } }),
        db.contentItem.count({ where: { status: "DRAFT" } }),
      ]);
    const tally = (rows: Array<{ status: string; _count: number }>) =>
      Object.fromEntries(rows.map((row) => [row.status, row._count]));
    return c.json({
      questions: tally(questions),
      drafts: tally(drafts),
      openReports,
      pipelineRuns24h: tally(runs),
      llmCostUsd24h: Number(cost._sum.costUsd ?? 0),
      activeExams: exams,
      activeTopics: topics,
      contentDrafts,
    });
  });

  // ---- Exams and papers -----------------------------------------------------------------------
  app.get("/exams", async (c) => {
    const exams = await db.exam.findMany({
      orderBy: { sortOrder: "asc" },
      include: {
        body: { select: { code: true, nameEn: true } },
        papers: { orderBy: { sortOrder: "asc" } },
        // Recruitment rounds, newest first, with their dates (for the exam's timeline).
        cycles: {
          orderBy: [{ year: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            label: true,
            year: true,
            status: true,
            vacancies: true,
            officialUrl: true,
            notificationUrl: true,
            notesEn: true,
            events: {
              orderBy: { startsAt: "asc" },
              select: {
                id: true,
                type: true,
                titleEn: true,
                startsAt: true,
                endsAt: true,
                isTentative: true,
                examPaperId: true,
              },
            },
          },
        },
      },
    });
    return c.json(exams);
  });

  const examPatch = z
    .object({
      nameEn: z.string().trim().min(2).max(200).optional(),
      nameAs: optionalText,
      shortNameEn: optionalText,
      shortNameAs: optionalText,
      descriptionEn: z.string().max(4000).nullable().optional(),
      descriptionAs: z.string().max(4000).nullable().optional(),
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    })
    .strict();

  app.patch("/exams/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, examPatch);
    if (!body.ok) return body.response;
    const before = await db.exam.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const exam = await tx.exam.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "exam.update",
        entity: "exams",
        entityId: exam.id,
        before,
        after: body.data,
      });
      return exam;
    });
    return c.json(updated);
  });

  const paperPatch = z
    .object({
      nameEn: z.string().trim().min(2).max(200).optional(),
      nameAs: optionalText,
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    })
    .strict();

  app.patch("/papers/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, paperPatch);
    if (!body.ok) return body.response;
    const before = await db.examPaper.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const paper = await tx.examPaper.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "paper.update",
        entity: "exam_papers",
        entityId: paper.id,
        before,
        after: body.data,
      });
      return paper;
    });
    return c.json(updated);
  });

  // ---- Subjects and the topic tree ------------------------------------------------------------
  app.get("/subjects", async (c) => {
    const subjects = await db.subject.findMany({
      orderBy: { sortOrder: "asc" },
      include: { _count: { select: { topics: true } } },
    });
    return c.json(subjects);
  });

  const subjectPatch = z
    .object({
      nameEn: z.string().trim().min(2).max(200).optional(),
      nameAs: optionalText,
      icon: optionalText,
      explanationRequired: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    })
    .strict();

  app.patch("/subjects/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, subjectPatch);
    if (!body.ok) return body.response;
    const before = await db.subject.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const subject = await tx.subject.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "subject.update",
        entity: "subjects",
        entityId: subject.id,
        before,
        after: body.data,
      });
      return subject;
    });
    return c.json(updated);
  });

  /** Every topic, with what uses it: questions, verified facts, published syllabi, targets. */
  app.get("/topics", async (c) => {
    const topics = await db.topic.findMany({
      orderBy: [{ subject: { sortOrder: "asc" } }, { path: "asc" }],
      include: {
        subject: { select: { id: true, code: true, nameEn: true } },
        _count: {
          select: {
            questionTopics: true,
            facts: { where: { verifiedAt: { not: null } } },
            generationTargets: true,
            syllabusTopics: { where: { syllabusSubject: { syllabus: { status: "PUBLISHED" } } } },
          },
        },
      },
    });
    return c.json(topics);
  });

  app.get("/subjects/:id/topics", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const topics = await db.topic.findMany({
      where: { subjectId: id.data },
      orderBy: [{ path: "asc" }],
      include: { _count: { select: { questionTopics: true } } },
    });
    return c.json(topics);
  });

  const topicCreate = z
    .object({
      subjectId: uuid,
      parentId: uuid.nullable().optional(),
      slug,
      nameEn: z.string().trim().min(2).max(200),
      nameAs: optionalText,
      generationNotes: z.string().max(4000).nullable().optional(),
    })
    .strict();

  // A topic's path is fixed at creation (questions and syllabi refer to it), so topics can be
  // renamed or deactivated but never moved.
  app.post("/topics", async (c) => {
    const body = await readBody(c, topicCreate);
    if (!body.ok) return body.response;
    const { subjectId, parentId, ...fields } = body.data;
    const subject = await db.subject.findUnique({ where: { id: subjectId } });
    if (!subject)
      return c.json(
        { error: "VALIDATION", issues: [{ path: "subjectId", message: "unknown subject" }] },
        400,
      );
    let path = `${subject.code.toLowerCase().replaceAll("_", "-")}/${fields.slug}`;
    let depth = 1;
    if (parentId) {
      const parent = await db.topic.findUnique({ where: { id: parentId } });
      if (!parent || parent.subjectId !== subjectId) {
        return c.json(
          {
            error: "VALIDATION",
            issues: [{ path: "parentId", message: "parent must belong to the subject" }],
          },
          400,
        );
      }
      path = `${parent.path}/${fields.slug}`;
      depth = parent.depth + 1;
    }
    try {
      const topic = await db.$transaction(async (tx) => {
        const created = await tx.topic.create({
          data: {
            subjectId,
            parentId: parentId ?? null,
            slug: fields.slug,
            nameEn: fields.nameEn,
            nameAs: fields.nameAs ?? null,
            generationNotes: fields.generationNotes ?? null,
            path,
            depth,
          },
        });
        await audit(tx, {
          actorId: c.get("staff").id,
          action: "topic.create",
          entity: "topics",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(topic, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "CONFLICT", message: `topic ${path} already exists` }, 409);
      throw error;
    }
  });

  const topicPatch = z
    .object({
      nameEn: z.string().trim().min(2).max(200).optional(),
      nameAs: optionalText,
      generationNotes: z.string().max(4000).nullable().optional(),
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    })
    .strict();

  app.patch("/topics/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, topicPatch);
    if (!body.ok) return body.response;
    const before = await db.topic.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const topic = await tx.topic.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "topic.update",
        entity: "topics",
        entityId: topic.id,
        before,
        after: body.data,
      });
      return topic;
    });
    return c.json(updated);
  });

  // ---- Generation targets (what the engine should build) ---------------------------------------
  app.get("/generation-targets", async (c) => {
    const targets = await db.generationTarget.findMany({
      orderBy: [{ priority: "desc" }, { topic: { path: "asc" } }],
      include: {
        topic: { select: { path: true, nameEn: true } },
        examPaper: { select: { code: true, exam: { select: { code: true } } } },
      },
    });
    // Published questions per primary topic and difficulty: the same count the engine uses to
    // find gaps (pipeline/src/examprep_engine/db.py).
    const counts = await db.$queryRaw<
      Array<{ topic_id: string; difficulty: string; count: number }>
    >`
      SELECT qt.topic_id::text, q.difficulty::text, count(*)::int AS count
        FROM question_topics qt
        JOIN questions q ON q.id = qt.question_id
       WHERE qt.is_primary AND q.status = 'PUBLISHED'
       GROUP BY qt.topic_id, q.difficulty`;
    const published = new Map(
      counts.map((row) => [`${row.topic_id}:${row.difficulty}`, row.count]),
    );
    return c.json(
      targets.map((target) => ({
        ...target,
        published: published.get(`${target.topicId}:${target.difficulty}`) ?? 0,
      })),
    );
  });

  const targetPut = z
    .object({
      topicId: uuid,
      examPaperId: uuid.nullable().default(null),
      difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
      targetCount: z.number().int().min(0).max(100_000),
      priority: z.number().int().min(0).max(100).default(50),
      isEnabled: z.boolean().default(true),
    })
    .strict();

  app.put("/generation-targets", async (c) => {
    const body = await readBody(c, targetPut);
    if (!body.ok) return body.response;
    const { topicId, examPaperId, difficulty, ...values } = body.data;
    const target = await db.$transaction(async (tx) => {
      const existing = await tx.generationTarget.findFirst({
        where: { topicId, examPaperId, difficulty },
      });
      const saved = existing
        ? await tx.generationTarget.update({ where: { id: existing.id }, data: values })
        : await tx.generationTarget.create({
            data: { topicId, examPaperId, difficulty, ...values },
          });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "generation_target.put",
        entity: "generation_targets",
        entityId: saved.id,
        before: existing,
        after: saved,
      });
      return saved;
    });
    return c.json(target);
  });

  // ---- Review queue ---------------------------------------------------------------------------
  const draftStatus = z
    .enum(["PENDING_CHECKS", "REJECTED_AUTO", "NEEDS_REVIEW", "APPROVED", "REJECTED"])
    .default("NEEDS_REVIEW");

  app.get("/drafts", async (c) => {
    const status = draftStatus.safeParse(c.req.query("status") ?? undefined);
    if (!status.success) return c.json({ error: "VALIDATION" }, 400);
    const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 200);
    const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
    // `ids` (comma-separated, at most 200) picks drafts in any status, e.g. for an export.
    const ids = c.req.query("ids")?.split(",").filter(Boolean);
    if (ids && (ids.length > 200 || !ids.every((id) => uuid.safeParse(id).success)))
      return c.json({ error: "VALIDATION" }, 400);
    const where = ids ? { id: { in: ids } } : { status: status.data };
    const [items, total] = await Promise.all([
      db.questionDraft.findMany({
        where,
        orderBy: [
          { confidence: { sort: "desc", nulls: "last" } },
          { createdAt: "asc" },
          { id: "asc" },
        ],
        skip: offset,
        take: limit,
        select: {
          id: true,
          status: true,
          payload: true,
          checks: true,
          confidence: true,
          nearestQuestionId: true,
          nearestSimilarity: true,
          rejectReason: true,
          createdAt: true,
          run: { select: { flow: true, createdAt: true } },
        },
      }),
      db.questionDraft.count({ where }),
    ]);
    return c.json({ items, total });
  });

  const approveBody = z.object({ payload: z.unknown().optional() }).strict();

  app.post("/drafts/:id/approve", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, approveBody);
    if (!body.ok) return body.response;
    try {
      const question = await promoteDraft(db, {
        draftId: id.data,
        reviewerId: c.get("staff").id,
        editedPayload: body.data.payload,
      });
      return c.json(question, 201);
    } catch (error) {
      if (error instanceof PromoteError) {
        const status = {
          NOT_FOUND: 404,
          NOT_REVIEWABLE: 409,
          DUPLICATE: 409,
          INVALID_PAYLOAD: 422,
          UNKNOWN_TOPIC: 422,
        } as const;
        return c.json(
          { error: error.code, message: error.message, details: error.details },
          status[error.code],
        );
      }
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "same question already exists" }, 409);
      throw error;
    }
  });

  const rejectBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

  app.post("/drafts/:id/reject", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, rejectBody);
    if (!body.ok) return body.response;
    const draft = await db.questionDraft.findUnique({
      where: { id: id.data },
      select: { status: true },
    });
    if (!draft) return c.json({ error: "NOT_FOUND" }, 404);
    if (draft.status === "APPROVED" || draft.status === "REJECTED") {
      return c.json({ error: "NOT_REVIEWABLE", message: `draft is ${draft.status}` }, 409);
    }
    await db.$transaction(async (tx) => {
      await tx.questionDraft.update({
        where: { id: id.data },
        data: {
          status: "REJECTED",
          rejectReason: body.data.reason,
          reviewedById: c.get("staff").id,
          reviewedAt: new Date(),
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "draft.reject",
        entity: "question_drafts",
        entityId: id.data,
        after: { reason: body.data.reason },
      });
    });
    return c.json({ ok: true });
  });

  // Bulk review: the same rules and side effects as the single actions, for a list of drafts
  // (at most BULK_BATCH_SIZE, one transaction) or for every draft in a pending list (the server
  // pages through it, one transaction per batch). Drafts no longer pending are skipped.
  const bulkBody = z
    .object({
      action: z.enum(["approve", "reject"]),
      ids: z.array(uuid).min(1).max(BULK_BATCH_SIZE).optional(),
      filter: z
        .object({ status: z.enum(REVIEWABLE_STATUSES) })
        .strict()
        .optional(),
      reason: z.string().trim().min(3).max(500).optional(),
    })
    .strict()
    .refine((body) => (body.ids === undefined) !== (body.filter === undefined), {
      message: "send either ids or filter",
    })
    .refine((body) => body.action === "reject" || body.reason === undefined, {
      message: "a reason goes with reject only",
      path: ["reason"],
    });

  app.post("/drafts/bulk", async (c) => {
    const body = await readBody(c, bulkBody);
    if (!body.ok) return body.response;
    try {
      const result = await bulkReview(db, { ...body.data, reviewerId: c.get("staff").id });
      return c.json(result);
    } catch (error) {
      // A draft published by someone else between our check and the insert.
      if (isUniqueViolation(error))
        return c.json(
          { error: "CONFLICT", message: "another reviewer changed these drafts; try again" },
          409,
        );
      throw error;
    }
  });

  registerSources(app, { db });
  registerProposals(app, { db });
  registerFacts(app, { db });
  registerQuestions(app, { db });
  registerContent(app, { db });
  registerSyllabus(app, { db });
  registerTests(app, { db });
  registerBilling(app, { db, redis, auth });
  registerPayments(app, { db, redis, play, logger });
  registerAdsAdmin(app, { db, redis });
  registerReleasesAdmin(app, { db, redis, releases });
  registerOtaAdmin(app, { db, redis });
  registerCoupons(app, { db });
  registerCreators(app, { db, redis, key, creatorUrl, linkBase });
  registerPyq(app, { db });
  registerNotes(app, { db });
  registerReferences(app, { db });
  registerEngineBudget(app, { db });
  registerEngineJobs(app, { db });
  registerPet(app, { db });

  // ---- Content engine runs --------------------------------------------------------------------
  app.get("/pipeline-runs", async (c) => {
    const runs = await db.pipelineRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { _count: { select: { drafts: true } } },
    });
    return c.json(runs.map((run) => ({ ...run, costUsd: Number(run.costUsd) })));
  });

  return app;
}
