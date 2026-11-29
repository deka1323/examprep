import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

const KINDS = [
  "RUN",
  "WALK",
  "CYCLE",
  "PULL_UPS",
  "PUSH_UPS",
  "SIT_UPS",
  "SQUATS",
  "SKIPPING",
  "LONG_JUMP",
  "HIGH_JUMP",
  "PLANK",
] as const;
const TIMED = new Set<string>(["RUN", "WALK", "CYCLE"]);

const text = z.string().trim().min(1).max(500).nullable();
const standardFields = z
  .object({
    kind: z.enum(KINDS),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().default(null),
    distanceM: z.number().int().min(50).max(100_000).nullable().default(null),
    maxSeconds: z.number().int().min(10).max(86_400).nullable().default(null),
    /** Centimetres for jumps, seconds for a plank, repetitions otherwise. */
    minValue: z.number().int().min(1).max(10_000).nullable().default(null),
    notesEn: text.default(null),
    notesAs: text.default(null),
    sourceUrl: z.url().max(1000).nullable().default(null),
    sortOrder: z.number().int().min(0).max(100).default(0),
    isActive: z.boolean().default(true),
  })
  .strict();

/** Timed events need a distance and a time limit; the others a minimum. */
function shapeError(s: z.infer<typeof standardFields>): string | null {
  if (TIMED.has(s.kind)) {
    if (s.distanceM === null || s.maxSeconds === null)
      return "a timed event needs a distance and a time limit";
    if (s.minValue !== null) return "a timed event has no minimum value";
  } else {
    if (s.minValue === null) return "set the minimum (cm, seconds or repetitions)";
    if (s.distanceM !== null || s.maxSeconds !== null)
      return "only timed events have a distance and time limit";
  }
  return null;
}

/**
 * Physical-test (PET) standards per exam paper, entered from the official notification. The
 * app compares students' best efforts with these.
 */
export function registerPet(app: AdminApp, { db }: AdminDeps) {
  app.get("/papers/:id/pet-standards", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const paper = await db.examPaper.findUnique({
      where: { id: id.data },
      select: {
        id: true,
        nameEn: true,
        exam: { select: { nameEn: true } },
        petStandards: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
      },
    });
    if (!paper) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(paper);
  });

  app.post("/papers/:id/pet-standards", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, standardFields);
    if (!body.ok) return body.response;
    const problem = shapeError(body.data);
    if (problem)
      return c.json({ error: "VALIDATION", issues: [{ path: "kind", message: problem }] }, 400);
    const paper = await db.examPaper.count({ where: { id: id.data } });
    if (!paper) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const created = await db.$transaction(async (tx) => {
      const standard = await tx.petStandard.create({
        data: { examPaperId: id.data, ...body.data },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "pet_standard.create",
        entity: "pet_standard",
        entityId: standard.id,
        after: standard,
      });
      return standard;
    });
    return c.json(created, 201);
  });

  app.put("/pet-standards/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, standardFields);
    if (!body.ok) return body.response;
    const problem = shapeError(body.data);
    if (problem)
      return c.json({ error: "VALIDATION", issues: [{ path: "kind", message: problem }] }, 400);
    const before = await db.petStandard.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const updated = await db.$transaction(async (tx) => {
      const standard = await tx.petStandard.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: staff.id,
        action: "pet_standard.update",
        entity: "pet_standard",
        entityId: standard.id,
        before,
        after: standard,
      });
      return standard;
    });
    return c.json(updated);
  });

  app.delete("/pet-standards/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const before = await db.petStandard.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      await tx.petStandard.delete({ where: { id: id.data } });
      await audit(tx, {
        actorId: staff.id,
        action: "pet_standard.delete",
        entity: "pet_standard",
        entityId: id.data,
        before,
      });
    });
    return c.json({ ok: true });
  });
}
