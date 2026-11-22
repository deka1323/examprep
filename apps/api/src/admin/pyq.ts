import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const httpsUrl = z.url({ protocol: /^https?$/ });

/**
 * Official previous-year papers to import. The content engine fetches each pending import,
 * extracts its questions as drafts marked PYQ <year>, and records the outcome here.
 */
export function registerPyq(app: AdminApp, { db }: AdminDeps) {
  app.get("/pyq-imports", async (c) => {
    const imports = await db.pyqImport.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        examPaper: {
          select: { code: true, nameEn: true, exam: { select: { code: true, nameEn: true } } },
        },
      },
    });
    return c.json(imports);
  });

  app.post("/pyq-imports", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          examPaperId: z.uuid(),
          year: z.number().int().min(1990).max(new Date().getFullYear()),
          paperUrl: httpsUrl,
          answerKeyUrl: httpsUrl.nullable().default(null),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const paper = await db.examPaper.findUnique({
      where: { id: body.data.examPaperId },
      select: { id: true },
    });
    if (!paper)
      return c.json(
        { error: "VALIDATION", issues: [{ path: "examPaperId", message: "unknown paper" }] },
        400,
      );
    try {
      const created = await db.$transaction(async (tx) => {
        const row = await tx.pyqImport.create({
          data: { ...body.data, createdById: c.get("staff").id },
        });
        await audit(tx, {
          actorId: c.get("staff").id,
          action: "pyq.import",
          entity: "pyq_imports",
          entityId: row.id,
          after: row,
        });
        return row;
      });
      return c.json(created, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json(
          { error: "CONFLICT", message: "this paper and year were already added" },
          409,
        );
      throw error;
    }
  });

  app.post("/pyq-imports/:id/retry", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const result = await db.pyqImport.updateMany({
      where: { id: id.data, status: "FAILED" },
      data: { status: "PENDING", error: null },
    });
    if (result.count === 0)
      return c.json({ error: "NOT_FAILED", message: "only failed imports can be retried" }, 409);
    return c.json({ ok: true });
  });
}
