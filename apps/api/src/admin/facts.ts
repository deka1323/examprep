import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

const statement = z.string().trim().min(20).max(600);
const factCreate = z
  .object({
    topicId: z.uuid(),
    statementEn: statement,
    statementAs: z.string().trim().min(10).max(800).nullable().optional(),
    sourceUrl: z.url({ protocol: /^https?$/ }),
    recheckAfter: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();
const factPatch = z
  .object({
    statementEn: statement.optional(),
    statementAs: z.string().trim().min(10).max(800).nullable().optional(),
    sourceUrl: z
      .url({ protocol: /^https?$/ })
      .nullable()
      .optional(),
    /** true marks the fact verified now (by you); false withdraws verification. */
    verified: z.boolean().optional(),
    recheckAfter: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();

/**
 * The verified fact base. GK and current-affairs questions are generated only from verified
 * facts, so verifying here is what lets the engine write questions for a topic.
 */
export function registerFacts(app: AdminApp, { db }: AdminDeps) {
  app.get("/fact-topics", async (c) => {
    const topics = await db.topic.findMany({
      where: { subject: { code: { in: ["GK", "CURRENT_AFFAIRS"] } } },
      orderBy: { path: "asc" },
      select: { id: true, path: true, nameEn: true, depth: true, isActive: true },
    });
    const counts = await db.factEntry.groupBy({
      by: ["topicId"],
      _count: { _all: true, verifiedAt: true },
    });
    const byTopic = new Map(counts.map((row) => [row.topicId, row._count]));
    return c.json(
      topics.map((topic) => ({
        ...topic,
        facts: byTopic.get(topic.id)?._all ?? 0,
        verified: byTopic.get(topic.id)?.verifiedAt ?? 0,
      })),
    );
  });

  app.get("/facts", async (c) => {
    const topicId = z
      .uuid()
      .optional()
      .safeParse(c.req.query("topicId") ?? undefined);
    const status = z
      .enum(["unverified", "verified", "all"])
      .default("unverified")
      .safeParse(c.req.query("status") ?? undefined);
    if (!topicId.success || !status.success) return c.json({ error: "VALIDATION" }, 400);
    const facts = await db.factEntry.findMany({
      where: {
        ...(topicId.data ? { topicId: topicId.data } : {}),
        ...(status.data === "verified"
          ? { verifiedAt: { not: null } }
          : status.data === "unverified"
            ? { verifiedAt: null }
            : {}),
      },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: {
        topic: { select: { path: true } },
        sourceDocument: { select: { title: true, url: true } },
      },
    });
    return c.json(facts);
  });

  app.post("/facts", async (c) => {
    const body = await readBody(c, factCreate);
    if (!body.ok) return body.response;
    const topic = await db.topic.findUnique({
      where: { id: body.data.topicId },
      select: { id: true },
    });
    if (!topic)
      return c.json(
        { error: "VALIDATION", issues: [{ path: "topicId", message: "unknown topic" }] },
        400,
      );
    const fact = await db.$transaction(async (tx) => {
      // Written by staff with a source: verified from the start.
      const created = await tx.factEntry.create({
        data: {
          topicId: body.data.topicId,
          statementEn: body.data.statementEn,
          statementAs: body.data.statementAs ?? null,
          sourceUrl: body.data.sourceUrl,
          recheckAfter: body.data.recheckAfter ? new Date(body.data.recheckAfter) : null,
          verifiedAt: new Date(),
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "fact.create",
        entity: "fact_entries",
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return c.json(fact, 201);
  });

  app.patch("/facts/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, factPatch);
    if (!body.ok) return body.response;
    const before = await db.factEntry.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const { verified, recheckAfter, ...fields } = body.data;
    const updated = await db.$transaction(async (tx) => {
      const fact = await tx.factEntry.update({
        where: { id: id.data },
        data: {
          ...fields,
          ...(verified === undefined ? {} : { verifiedAt: verified ? new Date() : null }),
          ...(recheckAfter === undefined
            ? {}
            : { recheckAfter: recheckAfter ? new Date(recheckAfter) : null }),
        },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action:
          verified === true ? "fact.verify" : verified === false ? "fact.unverify" : "fact.update",
        entity: "fact_entries",
        entityId: fact.id,
        before,
        after: body.data,
      });
      return fact;
    });
    return c.json(updated);
  });

  app.delete("/facts/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const before = await db.factEntry.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    await db.$transaction(async (tx) => {
      await tx.factEntry.delete({ where: { id: id.data } });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "fact.delete",
        entity: "fact_entries",
        entityId: id.data,
        before,
      });
    });
    return c.body(null, 204);
  });
}
