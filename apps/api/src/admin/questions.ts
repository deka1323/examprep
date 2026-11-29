import type { Database, Prisma } from "@examprep/db";
import { questionDraftPayloadSchema, type QuestionDraftPayload } from "@examprep/shared";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";
import { contentHash, payloadMath, topicIds, translationRows } from "./promote.ts";

const questionInclude = {
  translations: true,
  topics: { include: { topic: { select: { path: true } } } },
  stats: true,
  reports: { where: { status: "OPEN" as const }, orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.QuestionInclude;

type QuestionWithDetails = Prisma.QuestionGetPayload<{ include: typeof questionInclude }>;

/** A stored question in the contract shape, so the admin edits it with the draft editor. */
export function toPayload(question: QuestionWithDetails): QuestionDraftPayload {
  const translation = (language: "EN" | "AS") => {
    const t = question.translations.find((row) => row.language === language);
    if (!t) return undefined;
    return {
      stem: t.stem,
      options: t.options as string[],
      ...(t.explanation ? { explanation: t.explanation } : {}),
      ...(t.optionRationales
        ? { optionRationales: t.optionRationales as Array<string | null> }
        : {}),
    };
  };
  const en = translation("EN")!;
  const as = translation("AS");
  const topics = [...question.topics].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  return {
    format: question.format,
    difficulty: question.difficulty,
    topicPaths: topics.map((qt) => qt.topic.path),
    correctOption: question.correctOption,
    translations: { en, ...(as ? { as } : {}) },
    isCurrentAffairs: question.isCurrentAffairs,
    origin: question.origin === "MANUAL" ? "GENERATED" : question.origin,
    ...(question.pyqExamPaperId && question.pyqYear
      ? { pyq: { examPaperId: question.pyqExamPaperId, year: question.pyqYear } }
      : {}),
    ...(question.validUntil ? { validUntil: question.validUntil.toISOString() } : {}),
    ...(question.sourceUrl ? { sourceUrl: question.sourceUrl } : {}),
  };
}

export class QuestionEditError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "INVALID_PAYLOAD" | "UNKNOWN_TOPIC" | "DUPLICATE" | "RETIRED",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/**
 * Puts a question (back) into circulation, optionally with corrections. A correction keeps the
 * previous version as a revision, bumps the version and recomputes the duplicate hash. Open
 * student reports are resolved: accepted when something was fixed, rejected when the question
 * was checked and found correct.
 */
export async function republishQuestion(
  db: Database,
  input: { questionId: string; reviewerId: string; payload?: unknown; note?: string },
) {
  const question = await db.question.findUnique({
    where: { id: input.questionId },
    include: questionInclude,
  });
  if (!question) throw new QuestionEditError("NOT_FOUND", "question not found");
  if (question.status === "RETIRED")
    throw new QuestionEditError("RETIRED", "retired questions stay retired");

  let corrected: QuestionDraftPayload | undefined;
  if (input.payload !== undefined) {
    const parsed = questionDraftPayloadSchema.safeParse(input.payload);
    if (!parsed.success)
      throw new QuestionEditError(
        "INVALID_PAYLOAD",
        "payload does not match the contract",
        parsed.error.issues,
      );
    corrected = parsed.data;
  }
  const now = new Date();
  const math = corrected ? await payloadMath(corrected) : {};

  return db.$transaction(async (tx) => {
    if (corrected) {
      const { byPath, missing } = await topicIds(db, corrected.topicPaths);
      if (missing.length)
        throw new QuestionEditError("UNKNOWN_TOPIC", "unknown topic paths", missing);
      const hash = contentHash(corrected);
      const clash = await tx.question.findFirst({
        where: { contentHash: hash, id: { not: question.id } },
        select: { number: true },
      });
      if (clash)
        throw new QuestionEditError(
          "DUPLICATE",
          `same question already exists (Q#${clash.number})`,
        );
      await tx.questionRevision.create({
        data: {
          questionId: question.id,
          version: question.version,
          snapshot: toPayload(question) as object,
          changedById: input.reviewerId,
          changeReason: input.note ?? null,
        },
      });
      // The old embedding no longer describes the question; embed-questions makes a new one.
      await tx.$executeRaw`DELETE FROM question_embeddings WHERE question_id = ${question.id}::uuid`;
      await tx.questionTranslation.deleteMany({ where: { questionId: question.id } });
      await tx.questionTopic.deleteMany({ where: { questionId: question.id } });
      await tx.question.update({
        where: { id: question.id },
        data: {
          format: corrected.format,
          difficulty: corrected.difficulty,
          correctOption: corrected.correctOption,
          optionCount: corrected.translations.en.options.length,
          hasExplanation: Boolean(corrected.translations.en.explanation),
          isCurrentAffairs: corrected.isCurrentAffairs,
          origin: corrected.origin,
          pyqExamPaperId: corrected.pyq?.examPaperId ?? null,
          pyqYear: corrected.pyq?.year ?? null,
          validUntil: corrected.validUntil ? new Date(corrected.validUntil) : null,
          sourceUrl: corrected.sourceUrl ?? null,
          contentHash: hash,
          version: { increment: 1 },
          translations: { create: translationRows(corrected, now, math) },
          topics: {
            create: corrected.topicPaths.map((path, index) => ({
              topicId: byPath.get(path)!,
              isPrimary: index === 0,
            })),
          },
        },
      });
    }
    const updated = await tx.question.update({
      where: { id: question.id },
      data: {
        status: "PUBLISHED",
        suspendedReason: null,
        publishedAt: question.publishedAt ?? now,
      },
      select: { id: true, number: true, version: true },
    });
    await tx.questionReport.updateMany({
      where: { questionId: question.id, status: "OPEN" },
      data: {
        status: corrected ? "ACCEPTED" : "REJECTED",
        resolvedById: input.reviewerId,
        resolvedAt: now,
        resolution: corrected
          ? `corrected in version ${updated.version}`
          : "checked: the question is correct",
      },
    });
    await tx.questionStats.updateMany({
      where: { questionId: question.id },
      data: { openReports: 0 },
    });
    await tx.outboxEvent.create({
      data: {
        type: corrected ? "question.corrected" : "question.republished",
        aggregateId: question.id,
        payload: { questionId: question.id, version: updated.version },
      },
    });
    await audit(tx, {
      actorId: input.reviewerId,
      action: corrected ? "question.correct" : "question.republish",
      entity: "questions",
      entityId: question.id,
      before: {
        status: question.status,
        suspendedReason: question.suspendedReason,
        version: question.version,
      },
      after: { version: updated.version, note: input.note ?? null },
    });
    return updated;
  });
}

export function registerQuestions(app: AdminApp, { db }: AdminDeps) {
  app.get("/questions", async (c) => {
    const status = z
      .enum(["PUBLISHED", "SUSPENDED", "RETIRED", "IN_REVIEW"])
      .default("SUSPENDED")
      .safeParse(c.req.query("status") ?? undefined);
    if (!status.success) return c.json({ error: "VALIDATION" }, 400);
    const search = (c.req.query("q") ?? "").trim().slice(0, 200);
    const topic = (c.req.query("topic") ?? "").trim().slice(0, 200);
    const number = /^#?\d+$/.test(search) ? Number(search.replace("#", "")) : null;
    const where: Prisma.QuestionWhereInput = {
      status: status.data,
      ...(number !== null
        ? { number }
        : search
          ? { translations: { some: { stem: { contains: search, mode: "insensitive" } } } }
          : {}),
      ...(topic ? { topics: { some: { topic: { path: { startsWith: topic } } } } } : {}),
    };
    const [items, counts] = await Promise.all([
      db.question.findMany({
        where,
        include: questionInclude,
        orderBy: [{ updatedAt: "desc" }],
        // Enough for the admin table to sort and filter in the browser; search reaches the rest.
        take: 300,
      }),
      db.question.groupBy({ by: ["status"], _count: true }),
    ]);
    return c.json({
      counts: Object.fromEntries(counts.map((row) => [row.status, row._count])),
      items: items.map((question) => ({
        id: question.id,
        number: question.number,
        status: question.status,
        origin: question.origin,
        difficulty: question.difficulty,
        version: question.version,
        suspendedReason: question.suspendedReason,
        calibratedAt: question.calibratedAt,
        stats: question.stats,
        reports: question.reports.map((r) => ({
          id: r.id,
          reason: r.reason,
          note: r.note,
          language: r.language,
          createdAt: r.createdAt,
        })),
        payload: toPayload(question),
      })),
    });
  });

  const republishBody = z
    .object({ payload: z.unknown().optional(), note: z.string().trim().max(500).optional() })
    .strict();

  app.post("/questions/:id/republish", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, republishBody);
    if (!body.ok) return body.response;
    try {
      const result = await republishQuestion(db, {
        questionId: id.data,
        reviewerId: c.get("staff").id,
        payload: body.data.payload,
        note: body.data.note,
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof QuestionEditError) {
        const status = {
          NOT_FOUND: 404,
          RETIRED: 409,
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

  app.post("/questions/:id/retire", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z.object({ reason: z.string().trim().min(3).max(500) }).strict(),
    );
    if (!body.ok) return body.response;
    const question = await db.question.findUnique({
      where: { id: id.data },
      select: { status: true },
    });
    if (!question) return c.json({ error: "NOT_FOUND" }, 404);
    if (question.status === "RETIRED")
      return c.json({ error: "RETIRED", message: "already retired" }, 409);
    const now = new Date();
    await db.$transaction(async (tx) => {
      await tx.question.update({
        where: { id: id.data },
        data: { status: "RETIRED", retiredAt: now, suspendedReason: body.data.reason },
      });
      await tx.questionReport.updateMany({
        where: { questionId: id.data, status: "OPEN" },
        data: {
          status: "ACCEPTED",
          resolvedById: c.get("staff").id,
          resolvedAt: now,
          resolution: `question retired: ${body.data.reason}`,
        },
      });
      await tx.outboxEvent.create({
        data: { type: "question.retired", aggregateId: id.data, payload: { questionId: id.data } },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "question.retire",
        entity: "questions",
        entityId: id.data,
        before: question,
        after: { reason: body.data.reason },
      });
    });
    return c.json({ ok: true });
  });
}
