import { z } from "zod";

import type { Prisma } from "@examprep/db";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

const httpsUrl = z.url({ protocol: /^https?$/ });
const kinds = [
  "OFFICIAL_PAPER",
  "COACHING",
  "PRACTICE_SITE",
  "TEXTBOOK",
  "TEACHER",
  "OTHER",
] as const;
const rights = ["OFFICIAL", "OWNED", "LICENSED", "STYLE_ONLY"] as const;
const formats = [
  "SINGLE_CHOICE",
  "STATEMENT_BASED",
  "ASSERTION_REASON",
  "MATCH_THE_FOLLOWING",
  "FIGURE_BASED",
] as const;
/** The engine reads at most this much pasted text (pipeline reference.py MAX_TEXT_CHARS). */
const MAX_TEXT = 400_000;

const collectionCreate = z
  .object({
    name: z.string().trim().min(2).max(200),
    kind: z.enum(kinds),
    rights: z.enum(rights),
    examPaperId: z.uuid().nullable().default(null),
    year: z.number().int().min(1990).max(new Date().getFullYear()).nullable().default(null),
    url: httpsUrl.nullable().default(null),
    text: z.string().trim().min(20).max(MAX_TEXT).nullable().default(null),
    answerKeyUrl: httpsUrl.nullable().default(null),
    notes: z.string().trim().max(2000).nullable().default(null),
  })
  .strict()
  .superRefine((value, ctx) => {
    if ((value.url === null) === (value.text === null))
      ctx.addIssue({ code: "custom", path: ["url"], message: "give either a URL or pasted text" });
    if (value.rights === "OFFICIAL" && value.kind !== "OFFICIAL_PAPER")
      ctx.addIssue({
        code: "custom",
        path: ["rights"],
        message: "only an official paper has official rights",
      });
  });

const questionQuery = z.object({
  collectionId: z.uuid().optional(),
  examPaperId: z.uuid().optional(),
  /** A topic and everything under it. */
  topicPath: z.string().min(1).max(300).optional(),
  unclassified: z.enum(["true"]).optional(),
  format: z.enum(formats).optional(),
  language: z.enum(["AS", "EN", "BOTH"]).optional(),
  excluded: z.enum(["true", "false"]).default("false"),
  q: z.string().trim().min(2).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/**
 * The reference library: real questions that show the content engine how each exam asks its
 * questions. Staff add collections (a paper or page by URL, or pasted text) with where they came
 * from and what we may do with them; the engine transcribes and classifies them. Nothing here
 * is ever served to students.
 */
export function registerReferences(app: AdminApp, { db }: AdminDeps) {
  app.get("/reference-collections", async (c) => {
    const collections = await db.referenceCollection.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      omit: { text: true },
      include: {
        examPaper: {
          select: { code: true, nameEn: true, exam: { select: { code: true, nameEn: true } } },
        },
      },
    });
    return c.json(collections);
  });

  app.post("/reference-collections", async (c) => {
    const body = await readBody(c, collectionCreate);
    if (!body.ok) return body.response;
    if (body.data.examPaperId) {
      const paper = await db.examPaper.findUnique({
        where: { id: body.data.examPaperId },
        select: { id: true },
      });
      if (!paper)
        return c.json(
          { error: "VALIDATION", issues: [{ path: "examPaperId", message: "unknown paper" }] },
          400,
        );
    }
    if (body.data.url) {
      const existing = await db.referenceCollection.findFirst({
        where: { url: body.data.url, status: { not: "FAILED" } },
        select: { id: true },
      });
      if (existing)
        return c.json({ error: "CONFLICT", message: "this URL is already in the library" }, 409);
    }
    const created = await db.$transaction(async (tx) => {
      const row = await tx.referenceCollection.create({
        data: { ...body.data, createdById: c.get("staff").id },
        omit: { text: true },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "reference.collection.create",
        entity: "reference_collections",
        entityId: row.id,
        after: { ...row, textLength: body.data.text?.length ?? null },
      });
      return row;
    });
    return c.json(created, 201);
  });

  app.post("/reference-collections/:id/retry", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const result = await db.referenceCollection.updateMany({
      where: { id: id.data, status: "FAILED" },
      data: { status: "PENDING", error: null },
    });
    if (result.count === 0)
      return c.json({ error: "NOT_FAILED", message: "only failed imports can be retried" }, 409);
    return c.json({ ok: true });
  });

  app.get("/reference-questions", async (c) => {
    const query = questionQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "VALIDATION" }, 400);
    const filter = query.data;
    const where: Prisma.ReferenceQuestionWhereInput = {
      isExcluded: filter.excluded === "true",
      ...(filter.collectionId ? { collectionId: filter.collectionId } : {}),
      ...(filter.examPaperId ? { examPaperId: filter.examPaperId } : {}),
      ...(filter.format ? { format: filter.format } : {}),
      ...(filter.unclassified ? { topicId: null } : {}),
      ...(filter.topicPath
        ? {
            topic: {
              OR: [{ path: filter.topicPath }, { path: { startsWith: `${filter.topicPath}/` } }],
            },
          }
        : {}),
      ...(filter.language === "AS"
        ? { stemAs: { not: null } }
        : filter.language === "EN"
          ? { stemEn: { not: null } }
          : filter.language === "BOTH"
            ? { stemAs: { not: null }, stemEn: { not: null } }
            : {}),
      ...(filter.q
        ? {
            OR: [
              { stemEn: { contains: filter.q, mode: "insensitive" } },
              { stemAs: { contains: filter.q } },
              { pattern: { contains: filter.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      db.referenceQuestion.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { number: "asc" }],
        take: filter.limit,
        skip: filter.offset,
        omit: { embeddingModel: true },
        include: {
          topic: { select: { path: true, nameEn: true } },
          collection: { select: { name: true, kind: true, rights: true } },
          examPaper: { select: { code: true, exam: { select: { code: true } } } },
        },
      }),
      db.referenceQuestion.count({ where }),
    ]);
    return c.json({ items, total });
  });

  app.patch("/reference-questions/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ isExcluded: z.boolean() }).strict());
    if (!body.ok) return body.response;
    const before = await db.referenceQuestion.findUnique({
      where: { id: id.data },
      select: { isExcluded: true },
    });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    await db.$transaction(async (tx) => {
      await tx.referenceQuestion.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: body.data.isExcluded ? "reference.question.exclude" : "reference.question.include",
        entity: "reference_questions",
        entityId: id.data,
        before,
        after: body.data,
      });
    });
    return c.json({ ok: true });
  });

  /**
   * What the library holds per paper × subject × format, and in which languages, so staff can
   * see where real examples are thin (excluded questions are not counted).
   */
  app.get("/reference-coverage", async (c) => {
    const rows = await db.$queryRaw<
      Array<{
        exam_paper_id: string | null;
        paper: string | null;
        subject: string | null;
        format: string;
        total: number;
        assamese: number;
        english: number;
        unclassified: number;
      }>
    >`
      SELECT r.exam_paper_id::text,
             e.code || ' / ' || p.code AS paper,
             s.name_en AS subject,
             r.format::text,
             count(*)::int AS total,
             count(r.stem_as)::int AS assamese,
             count(r.stem_en)::int AS english,
             count(*) FILTER (WHERE r.topic_id IS NULL)::int AS unclassified
        FROM reference_questions r
        LEFT JOIN exam_papers p ON p.id = r.exam_paper_id
        LEFT JOIN exams e ON e.id = p.exam_id
        LEFT JOIN topics t ON t.id = r.topic_id
        LEFT JOIN subjects s ON s.id = t.subject_id
       WHERE NOT r.is_excluded
       GROUP BY r.exam_paper_id, e.code, p.code, s.name_en, r.format
       ORDER BY paper NULLS LAST, subject NULLS LAST, r.format`;
    return c.json(
      rows.map((row) => ({
        examPaperId: row.exam_paper_id,
        paper: row.paper,
        subject: row.subject,
        format: row.format,
        total: row.total,
        assamese: row.assamese,
        english: row.english,
        unclassified: row.unclassified,
      })),
    );
  });
}
