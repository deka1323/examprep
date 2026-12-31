import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf } from "../billing/access.ts";
import { freeChoices, proRequired, useFreeChoice } from "../billing/limits.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import { allowance } from "./practice.ts";
import { loadPaperQuestions, loadQuestions } from "./questions.ts";

const uuid = z.uuid();
const yearParam = z.coerce.number().int().min(1990).max(2100);

/**
 * The study library of a paper: notes (published PDFs, grouped by subject in the app) and
 * previous-year papers (the official questions of each year, practised as one set).
 */
export function registerLibrary(app: StudentApp, { db, redis }: StudentDeps & { redis: Redis }) {
  /** Basic students read the notes of one subject: their free subject (null when not chosen). */
  async function notesPlan(userId: string) {
    const { limits } = await accessOf(db, redis, userId, null);
    if (!limits.notesOneSubject) return { limits, choice: null, oneSubject: false };
    const choice = (await freeChoices(db, userId, "NOTES_SUBJECT", limits)).get("") ?? null;
    return { limits, choice, oneSubject: true };
  }

  /**
   * Notes of a paper. For Basic students, notes outside their free subject are `locked`; the
   * first subject they open becomes the free one, and they may switch after a waiting time.
   */
  app.get("/papers/:id/notes", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const plan = await notesPlan(c.get("student").id);
    const freeSubjectId = plan.choice?.choiceId ?? null;
    const notes = await db.note.findMany({
      where: { examPaperId: id.data, isPublished: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
      select: {
        id: true,
        titleEn: true,
        titleAs: true,
        language: true,
        sizeBytes: true,
        sha256: true,
        updatedAt: true,
        subject: { select: { id: true, nameEn: true, nameAs: true } },
      },
    });
    return c.json({
      oneSubject: plan.oneSubject,
      freeSubjectId,
      switchAt: plan.choice?.switchAt ?? null,
      canSwitch: plan.choice ? plan.choice.switchAt <= new Date() : false,
      switchAfterDays: plan.limits.switchAfterDays,
      notes: notes.map((n) => ({
        ...n,
        nameEn: n.titleEn,
        nameAs: n.titleAs,
        language: n.language === "AS" ? "as" : "en",
        locked:
          plan.oneSubject &&
          freeSubjectId !== null &&
          n.subject !== null &&
          n.subject.id !== freeSubjectId,
      })),
    });
  });

  /** Basic: choose (or, after the waiting time, change) the subject whose notes are free. */
  app.put("/notes/subject", async (c) => {
    const body = await readBody(
      c,
      z.object({ subjectId: z.uuid(), switch: z.boolean().optional() }).strict(),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const plan = await notesPlan(userId);
    if (!plan.oneSubject) return c.json({ ok: true });
    const used = await useFreeChoice(db, {
      userId,
      kind: "NOTES_SUBJECT",
      scope: "",
      wanted: body.data.subjectId,
      switchTo: body.data.switch ?? false,
      limits: plan.limits,
    });
    if (!used.ok)
      return proRequired(c, "NOTES_SUBJECT", {
        freeSubjectId: used.current,
        switchAt: used.switchAt,
        canSwitch: used.canSwitch,
      });
    return c.json({ ok: true, switched: used.switched });
  });

  /** The PDF. Its hash is the ETag, so a phone that already has it downloads nothing. */
  app.get("/notes/:id/file", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const note = await db.note.findFirst({
      where: { id: id.data, isPublished: true },
      select: { sha256: true, subjectId: true },
    });
    if (!note) return c.json({ error: "NOT_FOUND" }, 404);
    if (note.subjectId) {
      // Basic: the first subject opened becomes the free one; others need Pro (or a switch).
      const userId = c.get("student").id;
      const plan = await notesPlan(userId);
      if (plan.oneSubject) {
        const used = await useFreeChoice(db, {
          userId,
          kind: "NOTES_SUBJECT",
          scope: "",
          wanted: note.subjectId,
          switchTo: false,
          limits: plan.limits,
        });
        if (!used.ok)
          return proRequired(c, "NOTES_SUBJECT", {
            freeSubjectId: used.current,
            switchAt: used.switchAt,
            canSwitch: used.canSwitch,
          });
      }
    }
    const etag = `"${note.sha256}"`;
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304, { ETag: etag });
    const file = await db.noteFile.findUnique({ where: { noteId: id.data } });
    if (!file) return c.json({ error: "NOT_FOUND" }, 404);
    return c.body(new Uint8Array(file.bytes), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=86400",
      ETag: etag,
    });
  });

  /** The years with official questions for this paper, newest first. */
  app.get("/papers/:id/pyq", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const userId = c.get("student").id;
    const years = await db.question.groupBy({
      by: ["pyqYear"],
      where: {
        pyqExamPaperId: id.data,
        origin: "PYQ_OFFICIAL",
        status: "PUBLISHED",
        pyqYear: { not: null },
      },
      _count: { _all: true },
      orderBy: { pyqYear: "desc" },
    });
    // How many of each year's questions the student has already answered.
    const seen = await db.$queryRaw<Array<{ year: number; seen: bigint }>>`
      SELECT q.pyq_year::int AS year, count(*) AS seen
        FROM user_question_states s
        JOIN questions q ON q.id = s.question_id
       WHERE s.user_id = ${userId}::uuid
         AND q.pyq_exam_paper_id = ${id.data}::uuid
         AND q.origin = 'PYQ_OFFICIAL'
         AND q.status = 'PUBLISHED'
       GROUP BY q.pyq_year`;
    const seenBy = new Map(seen.map((s) => [s.year, Number(s.seen)]));
    return c.json(
      years.map((y) => ({
        year: y.pyqYear!,
        questions: y._count._all,
        answered: seenBy.get(y.pyqYear!) ?? 0,
      })),
    );
  });

  /** The published questions of one year's paper, in the paper's order. */
  const paperQuestions = (examPaperId: string, pyqYear: number) =>
    db.question.findMany({
      where: {
        pyqExamPaperId: examPaperId,
        pyqYear,
        origin: "PYQ_OFFICIAL",
        status: "PUBLISHED",
      },
      orderBy: { number: "asc" },
      select: { id: true },
    });

  /**
   * One year's whole paper to read, without answers. Reading is free: it does not use the
   * day's questions.
   */
  app.get("/papers/:id/pyq/:year/paper", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const year = yearParam.safeParse(c.req.param("year"));
    if (!id.success || !year.success) return c.json({ error: "NOT_FOUND" }, 404);
    const [rows, imports] = await Promise.all([
      paperQuestions(id.data, year.data),
      db.pyqImport.findMany({
        where: { examPaperId: id.data, year: year.data, status: "DONE" },
        orderBy: { createdAt: "asc" },
        select: { paperUrl: true, sourceDocumentId: true },
      }),
    ]);
    if (rows.length === 0) return c.json({ error: "NOT_FOUND" }, 404);
    const documentIds = imports.flatMap((i) => i.sourceDocumentId ?? []);
    const files = documentIds.length
      ? await db.$queryRaw<Array<{ id: string; sha256: string; sizeBytes: number }>>`
          SELECT d.id, d.content_hash AS sha256, length(f.bytes) AS "sizeBytes"
            FROM source_document_files f JOIN source_documents d ON d.id = f.document_id
           WHERE d.id = ANY(${documentIds}::uuid[])`
      : [];
    return c.json({
      year: year.data,
      questions: await loadPaperQuestions(
        db,
        rows.map((r) => r.id),
      ),
      officialFiles: documentIds.flatMap((docId) => files.find((f) => f.id === docId) ?? []),
      // Links to the boards' websites, for app builds up to 1004.
      officialPdfs: imports.map((i) => i.paperUrl),
    });
  });

  /** The printed question paper itself (only papers whose questions are in the app). */
  app.get("/pyq-files/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const file = await db.sourceDocumentFile.findFirst({
      where: { documentId: id.data, document: { pyqImports: { some: { status: "DONE" } } } },
    });
    if (!file) return c.json({ error: "NOT_FOUND" }, 404);
    return c.body(new Uint8Array(file.bytes), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=86400",
    });
  });

  /** One year's paper as a practice set, in the paper's order. */
  app.get("/papers/:id/pyq/:year", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const year = yearParam.safeParse(c.req.param("year"));
    if (!id.success || !year.success) return c.json({ error: "NOT_FOUND" }, 404);
    const userId = c.get("student").id;
    const rows = await paperQuestions(id.data, year.data);
    if (rows.length === 0) return c.json({ error: "NOT_FOUND" }, 404);
    const allowed = await allowance(db, redis, userId, id.data, rows.length);
    if (allowed.blocked) return c.json(allowed.blocked, 402);
    return c.json({
      year: year.data,
      total: rows.length,
      questions: await loadQuestions(
        db,
        rows.slice(0, allowed.count).map((r) => r.id),
        userId,
      ),
    });
  });
}
