import type { Prisma } from "@examprep/db";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

const kinds = ["TIP", "MOTIVATION", "REMINDER", "STUDY_HACK", "EXAM_STRATEGY"] as const;
/** Reminders are push notifications: kept short enough to show in full. */
const maxLength = (kind: (typeof kinds)[number]) => (kind === "REMINDER" ? 120 : 280);

const itemPatch = z
  .object({
    title: z.string().trim().max(120).nullable().optional(),
    body: z.string().trim().min(5).max(280).optional(),
    tags: z
      .array(z.string().regex(/^[a-z_]+(:[a-z_]+)?$/))
      .max(10)
      .optional(),
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  })
  .strict();

const itemCreate = z
  .object({
    kind: z.enum(kinds),
    language: z.enum(["AS", "EN"]),
    title: z.string().trim().max(120).nullable().optional(),
    body: z.string().trim().min(5).max(280),
    tags: z
      .array(z.string().regex(/^[a-z_]+(:[a-z_]+)?$/))
      .max(10)
      .default([]),
  })
  .strict();

/** Tips, motivation and reminders: the engine drafts them weekly; staff approve or write them. */
export function registerContent(app: AdminApp, { db }: AdminDeps) {
  app.get("/content-items", async (c) => {
    const status = z
      .enum(["DRAFT", "PUBLISHED", "ARCHIVED"])
      .default("DRAFT")
      .safeParse(c.req.query("status") ?? undefined);
    const kind = z
      .enum(kinds)
      .optional()
      .safeParse(c.req.query("kind") ?? undefined);
    const language = z
      .enum(["AS", "EN"])
      .optional()
      .safeParse(c.req.query("language") ?? undefined);
    if (!status.success || !kind.success || !language.success)
      return c.json({ error: "VALIDATION" }, 400);
    const where: Prisma.ContentItemWhereInput = {
      status: status.data,
      ...(kind.data ? { kind: kind.data } : {}),
      ...(language.data ? { language: language.data } : {}),
    };
    const [items, counts] = await Promise.all([
      db.contentItem.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { language: "asc" }],
        take: 200,
      }),
      db.contentItem.groupBy({ by: ["status"], _count: true }),
    ]);
    return c.json({
      items,
      counts: Object.fromEntries(counts.map((row) => [row.status, row._count])),
    });
  });

  app.post("/content-items", async (c) => {
    const body = await readBody(c, itemCreate);
    if (!body.ok) return body.response;
    if (body.data.body.length > maxLength(body.data.kind)) {
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "body", message: `at most ${maxLength(body.data.kind)} characters` }],
        },
        400,
      );
    }
    const item = await db.$transaction(async (tx) => {
      const created = await tx.contentItem.create({
        data: {
          ...body.data,
          title: body.data.title ?? null,
          status: "PUBLISHED",
          isGenerated: false,
          approvedAt: new Date(),
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "content.create",
        entity: "content_items",
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return c.json(item, 201);
  });

  app.patch("/content-items/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, itemPatch);
    if (!body.ok) return body.response;
    const before = await db.contentItem.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const text = body.data.body ?? before.body;
    if (text.length > maxLength(before.kind)) {
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "body", message: `at most ${maxLength(before.kind)} characters` }],
        },
        400,
      );
    }
    const updated = await db.$transaction(async (tx) => {
      const item = await tx.contentItem.update({
        where: { id: id.data },
        data: {
          ...body.data,
          ...(body.data.status === "PUBLISHED" && before.status !== "PUBLISHED"
            ? { approvedAt: new Date() }
            : {}),
        },
      });
      const action =
        body.data.status === "PUBLISHED"
          ? "content.approve"
          : body.data.status === "ARCHIVED"
            ? "content.archive"
            : "content.update";
      await audit(tx, {
        actorId: c.get("staff").id,
        action,
        entity: "content_items",
        entityId: item.id,
        before,
        after: body.data,
      });
      return item;
    });
    return c.json(updated);
  });
}
