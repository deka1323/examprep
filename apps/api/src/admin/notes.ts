import { createHash } from "node:crypto";

import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

/** Largest PDF accepted (Nginx allows a little more for the form around it). */
export const NOTE_MAX_BYTES = 25 * 1024 * 1024;

const meta = z
  .object({
    examPaperId: z.uuid(),
    subjectId: z.uuid().nullable().default(null),
    titleEn: z.string().trim().min(1).max(200),
    titleAs: z.string().trim().min(1).max(200).nullable().default(null),
    language: z.enum(["EN", "AS"]),
    isPublished: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .strict();

const select = {
  id: true,
  examPaperId: true,
  subjectId: true,
  titleEn: true,
  titleAs: true,
  language: true,
  sizeBytes: true,
  sha256: true,
  isPublished: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  examPaper: {
    select: {
      code: true,
      nameEn: true,
      exam: { select: { code: true, shortNameEn: true, nameEn: true } },
    },
  },
  subject: { select: { nameEn: true } },
} as const;

/** True when the bytes start like a PDF ("%PDF-"). */
function isPdf(bytes: Uint8Array) {
  return (
    bytes.length > 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Study notes (PDFs) per exam paper. Uploaded as multipart form data: a `file` and a `meta`
 * JSON field; edited (title, subject, published…) as JSON. Students see published notes only.
 */
export function registerNotes(app: AdminApp, { db }: AdminDeps) {
  app.get("/notes", async (c) => {
    const paperId = c.req.query("paperId");
    const notes = await db.note.findMany({
      where: paperId && z.uuid().safeParse(paperId).success ? { examPaperId: paperId } : {},
      orderBy: [{ examPaperId: "asc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
      take: 500,
      select,
    });
    return c.json(notes);
  });

  app.post("/notes", async (c) => {
    let form: Record<string, string | File | (string | File)[]>;
    try {
      form = await c.req.parseBody();
    } catch {
      return c.json(
        { error: "VALIDATION", issues: [{ path: "file", message: "send a form" }] },
        400,
      );
    }
    const file = form.file;
    if (!(file instanceof File))
      return c.json(
        { error: "VALIDATION", issues: [{ path: "file", message: "choose a PDF" }] },
        400,
      );
    if (file.size > NOTE_MAX_BYTES)
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "file", message: "the PDF is larger than 25 MB" }],
        },
        400,
      );
    let parsedMeta: unknown;
    try {
      parsedMeta = JSON.parse(typeof form.meta === "string" ? form.meta : "");
    } catch {
      return c.json({ error: "VALIDATION", issues: [{ path: "meta", message: "missing" }] }, 400);
    }
    const parsed = meta.safeParse(parsedMeta);
    if (!parsed.success)
      return c.json(
        {
          error: "VALIDATION",
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        400,
      );
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isPdf(bytes))
      return c.json({ error: "VALIDATION", issues: [{ path: "file", message: "not a PDF" }] }, 400);
    const paper = await db.examPaper.findUnique({
      where: { id: parsed.data.examPaperId },
      select: { id: true },
    });
    if (!paper)
      return c.json(
        { error: "VALIDATION", issues: [{ path: "examPaperId", message: "unknown paper" }] },
        400,
      );
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const created = await db.$transaction(async (tx) => {
      const note = await tx.note.create({
        data: {
          ...parsed.data,
          sizeBytes: bytes.length,
          sha256,
          createdById: c.get("staff").id,
          file: { create: { bytes } },
        },
        select,
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "note.create",
        entity: "notes",
        entityId: note.id,
        after: { ...note, examPaper: undefined, subject: undefined },
      });
      return note;
    });
    return c.json(created, 201);
  });

  app.patch("/notes/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, meta.partial().strict());
    if (!body.ok) return body.response;
    const before = await db.note.findUnique({ where: { id: id.data }, select });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const note = await tx.note.update({ where: { id: id.data }, data: body.data, select });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "note.update",
        entity: "notes",
        entityId: note.id,
        before: { ...before, examPaper: undefined, subject: undefined },
        after: { ...note, examPaper: undefined, subject: undefined },
      });
      return note;
    });
    return c.json(updated);
  });

  app.delete("/notes/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const before = await db.note.findUnique({ where: { id: id.data }, select });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    await db.$transaction(async (tx) => {
      await tx.note.delete({ where: { id: id.data } });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "note.delete",
        entity: "notes",
        entityId: id.data,
        before: { ...before, examPaper: undefined, subject: undefined },
      });
    });
    return c.body(null, 204);
  });

  /** The PDF itself, for staff to check what students will see. */
  app.get("/notes/:id/file", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const file = await db.noteFile.findUnique({ where: { noteId: id.data } });
    if (!file) return c.json({ error: "NOT_FOUND" }, 404);
    return c.body(new Uint8Array(file.bytes), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
    });
  });
}
