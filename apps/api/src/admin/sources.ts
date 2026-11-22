import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const sourceFields = {
  name: z.string().trim().min(2).max(200),
  kind: z.enum(["OFFICIAL", "AGGREGATOR", "NEWS", "GOVERNMENT_PRESS", "TEXTBOOK"]),
  url: z.url({ protocol: /^https?$/ }),
  /** Minimum 15 minutes: polite to the sites we watch. */
  crawlEveryMinutes: z
    .number()
    .int()
    .min(15)
    .max(60 * 24 * 30),
  trust: z.number().min(0).max(1),
  needsBrowser: z.boolean(),
  isEnabled: z.boolean(),
};

const sourceCreate = z
  .object({
    ...sourceFields,
    crawlEveryMinutes: sourceFields.crawlEveryMinutes.default(1440),
    trust: sourceFields.trust.optional(),
    needsBrowser: sourceFields.needsBrowser.default(false),
    isEnabled: sourceFields.isEnabled.default(true),
  })
  .strict();
const sourcePatch = z.object(sourceFields).partial().strict();

/** Official sites have full trust by default; others less, which scales proposal confidence. */
const DEFAULT_TRUST = {
  OFFICIAL: 1,
  GOVERNMENT_PRESS: 0.9,
  TEXTBOOK: 0.9,
  NEWS: 0.6,
  AGGREGATOR: 0.5,
} as const;

/** Sites the content engine watches for notices and facts. */
export function registerSources(app: AdminApp, { db }: AdminDeps) {
  app.get("/sources", async (c) => {
    const sources = await db.source.findMany({
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      include: { _count: { select: { documents: true } } },
    });
    return c.json(sources);
  });

  app.post("/sources", async (c) => {
    const body = await readBody(c, sourceCreate);
    if (!body.ok) return body.response;
    try {
      const source = await db.$transaction(async (tx) => {
        const created = await tx.source.create({
          data: { ...body.data, trust: body.data.trust ?? DEFAULT_TRUST[body.data.kind] },
        });
        await audit(tx, {
          actorId: c.get("staff").id,
          action: "source.create",
          entity: "sources",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(source, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "CONFLICT", message: "this URL is already a source" }, 409);
      throw error;
    }
  });

  app.patch("/sources/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, sourcePatch);
    if (!body.ok) return body.response;
    const before = await db.source.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const updated = await db.$transaction(async (tx) => {
      const source = await tx.source.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "source.update",
        entity: "sources",
        entityId: source.id,
        before,
        after: body.data,
      });
      return source;
    });
    return c.json(updated);
  });

  /** Makes the source due again, so the next engine run checks it. */
  app.post("/sources/:id/check-now", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const result = await db.source.updateMany({
      where: { id: id.data },
      data: { lastCrawledAt: null },
    });
    if (result.count === 0) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ ok: true });
  });
}
