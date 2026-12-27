import type { Database } from "@examprep/db";
import { z } from "zod";

import { countKeys } from "../ota/routes.ts";
import type { Redis } from "../redis.ts";
import { audit } from "./audit.ts";
import type { AdminApp } from "./context.ts";
import { readBody } from "./http.ts";

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rollout"), rolloutPct: z.number().int().min(1).max(100) }).strict(),
  z.object({ action: z.literal("rollback") }).strict(),
  z.object({ action: z.literal("embedded") }).strict(),
]);

const select = {
  id: true,
  runtimeVersion: true,
  message: true,
  gitSha: true,
  status: true,
  rolloutPct: true,
  undoId: true,
  createdAt: true,
  updatedAt: true,
  runtime: { select: { appVersion: true, build: true } },
} as const;

/**
 * Over-the-air updates: how far the newest one of each native build is rolled out, and taking it
 * back. Publishing is done by GitHub Actions. Phones ask at each start, so a change reaches a
 * phone the next time the app opens and shows the time after that.
 */
export function registerOtaAdmin(app: AdminApp, { db, redis }: { db: Database; redis: Redis }) {
  app.get("/ota-updates", async (c) => {
    const [rows, runtimes] = await Promise.all([
      db.otaUpdate.findMany({ orderBy: { createdAt: "desc" }, take: 50, select }),
      db.otaRuntime.findMany({ orderBy: { updatedAt: "desc" }, take: 20 }),
    ]);
    const newest = new Map<string, string>();
    for (const u of rows) if (!newest.has(u.runtimeVersion)) newest.set(u.runtimeVersion, u.id);
    // Approximate (HyperLogLog); an unreachable Redis reads as "not known".
    const phones = (key: string) => redis.pfcount(key).catch(() => null);
    return c.json({
      runtimes,
      updates: await Promise.all(
        rows.map(async (u) => ({
          ...u,
          isNewest: newest.get(u.runtimeVersion) === u.id,
          phones: await phones(countKeys.running(u.id)),
          failedPhones: await phones(countKeys.failed(u.id)),
        })),
      ),
    });
  });

  app.post("/ota-updates/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, change);
    if (!body.ok) return body.response;
    const { data } = body;
    const staff = c.get("staff");
    const result = await db.$transaction(async (tx) => {
      const found = await tx.otaUpdate.findUnique({ where: { id: id.data }, select });
      if (!found) return { error: "NOT_FOUND", message: "no such update", status: 404 as const };
      // One publish or admin change at a time per native build.
      await tx.$queryRaw`SELECT 1 FROM ota_runtimes WHERE runtime_version = ${found.runtimeVersion} FOR UPDATE`;
      const before = await tx.otaUpdate.findFirstOrThrow({
        where: { runtimeVersion: found.runtimeVersion },
        orderBy: { createdAt: "desc" },
        select,
      });
      const no = (error: string, message: string) => ({ error, message, status: 409 as const });
      if (before.id !== id.data) return no("NOT_NEWEST", "a newer update has replaced this one");
      if (
        before.status === "EMBEDDED" ||
        (before.status !== "ACTIVE" && data.action !== "embedded")
      )
        return no("TAKEN_BACK", "this update was already taken back; publish a new one");
      if (data.action === "rollout" && data.rolloutPct <= before.rolloutPct)
        return no("ONLY_UP", "a rollout only grows; roll back to take the update away");
      const after = await tx.otaUpdate.update({
        where: { id: id.data },
        data:
          data.action === "rollout"
            ? { rolloutPct: data.rolloutPct }
            : // With nothing live before it, the way back is the code inside the app.
              { status: data.action === "rollback" && before.undoId ? "ROLLED_BACK" : "EMBEDDED" },
        select,
      });
      await audit(tx, {
        actorId: staff.id,
        action: `ota.${data.action}`,
        entity: "ota_updates",
        entityId: id.data,
        before: { status: before.status, rolloutPct: before.rolloutPct },
        after: { status: after.status, rolloutPct: after.rolloutPct },
      });
      return { after };
    });
    if ("error" in result)
      return c.json({ error: result.error, message: result.message }, result.status);
    return c.json(result.after);
  });
}
