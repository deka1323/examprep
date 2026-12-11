import type { Database, Prisma } from "@examprep/db";
import { z } from "zod";

import { FLAG_KEY, flagRules, forgetFlags, rulesWithDefaults } from "../flags.ts";
import type { Redis } from "../redis.ts";
import { releaseInput, type ReleaseCache } from "../releases.ts";
import { audit } from "./audit.ts";
import type { AdminApp } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const releasePatch = z
  .object({
    version: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+$/, "a version like 1.4.0"),
    minSupportedBuild: z.number().int().min(1),
    notesEn: z.string().trim().max(1000).nullable(),
    notesAs: z.string().trim().max(1000).nullable(),
  })
  .partial()
  .strict();

const description = z.string().trim().min(1).max(300);
const flagInput = z
  .object({
    key: z.string().regex(FLAG_KEY, "lowercase letters, digits and _, starting with a letter"),
    description,
    enabled: z.boolean(),
    rules: flagRules,
  })
  .strict();
const flagPatch = flagInput.omit({ key: true }).partial().strict();

const blankToNull = (text: string | null | undefined) =>
  text === undefined ? undefined : text === null || text === "" ? null : text;

/**
 * App releases (the minimum supported build, "What's new" notes) and feature flags. Changes
 * reach this API process at once and every other process within a minute.
 */
export function registerReleasesAdmin(
  app: AdminApp,
  { db, redis, releases }: { db: Database; redis: Redis; releases?: ReleaseCache },
) {
  // ---- Releases --------------------------------------------------------------------------------
  app.get("/releases", async (c) => {
    const rows = await db.appRelease.findMany({ orderBy: { build: "desc" } });
    return c.json({ releases: rows });
  });

  app.post("/releases", async (c) => {
    const body = await readBody(c, releaseInput);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    const data = {
      ...body.data,
      notesEn: blankToNull(body.data.notesEn) ?? null,
      notesAs: blankToNull(body.data.notesAs) ?? null,
    };
    const newest = await db.appRelease.findFirst({ orderBy: { build: "desc" } });
    if (newest && data.build < newest.build) {
      return c.json(
        { error: "OLDER_BUILD", message: `build ${newest.build} is already recorded` },
        409,
      );
    }
    try {
      const row = await db.$transaction(async (tx) => {
        const created = await tx.appRelease.create({ data });
        await audit(tx, {
          actorId: staff.id,
          action: "release.create",
          entity: "app_release",
          entityId: String(created.build),
          after: created,
        });
        return created;
      });
      releases?.forget();
      return c.json(row, 201);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return c.json({ error: "EXISTS", message: `build ${data.build} is already recorded` }, 409);
      }
      throw error;
    }
  });

  app.patch("/releases/:build", async (c) => {
    const build = Number(c.req.param("build"));
    if (!Number.isInteger(build)) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, releasePatch);
    if (!body.ok) return body.response;
    const before = await db.appRelease.findUnique({ where: { build } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    if ((body.data.minSupportedBuild ?? before.minSupportedBuild) > build) {
      return c.json(
        {
          error: "VALIDATION",
          issues: [
            {
              path: "minSupportedBuild",
              message: "the minimum supported build can't be above the release's own build",
            },
          ],
        },
        400,
      );
    }
    const staff = c.get("staff");
    const data = {
      ...body.data,
      notesEn: blankToNull(body.data.notesEn),
      notesAs: blankToNull(body.data.notesAs),
    };
    const row = await db.$transaction(async (tx) => {
      const updated = await tx.appRelease.update({ where: { build }, data });
      await audit(tx, {
        actorId: staff.id,
        action: "release.update",
        entity: "app_release",
        entityId: String(build),
        before,
        after: updated,
      });
      return updated;
    });
    releases?.forget();
    return c.json(row);
  });

  app.delete("/releases/:build", async (c) => {
    const build = Number(c.req.param("build"));
    if (!Number.isInteger(build)) return c.json({ error: "NOT_FOUND" }, 404);
    const before = await db.appRelease.findUnique({ where: { build } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      await tx.appRelease.delete({ where: { build } });
      await audit(tx, {
        actorId: staff.id,
        action: "release.delete",
        entity: "app_release",
        entityId: String(build),
        before,
      });
    });
    releases?.forget();
    return c.body(null, 204);
  });

  // ---- Feature flags ---------------------------------------------------------------------------
  const flagView = (row: {
    key: string;
    enabled: boolean;
    rules: Prisma.JsonValue;
    description: string | null;
    updatedAt: Date;
  }) => ({ ...row, rules: rulesWithDefaults(row.rules) });

  app.get("/flags", async (c) => {
    const rows = await db.featureFlag.findMany({ orderBy: { key: "asc" } });
    return c.json({ flags: rows.map(flagView) });
  });

  app.post("/flags", async (c) => {
    const body = await readBody(c, flagInput);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    try {
      const row = await db.$transaction(async (tx) => {
        const created = await tx.featureFlag.create({
          data: {
            key: body.data.key,
            description: body.data.description,
            enabled: body.data.enabled,
            rules: body.data.rules,
            updatedById: staff.id,
          },
        });
        await audit(tx, {
          actorId: staff.id,
          action: "flag.create",
          entity: "feature_flag",
          entityId: created.key,
          after: created,
        });
        return created;
      });
      await forgetFlags(redis);
      return c.json(flagView(row), 201);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return c.json({ error: "EXISTS", message: `a flag "${body.data.key}" exists` }, 409);
      }
      throw error;
    }
  });

  app.patch("/flags/:key", async (c) => {
    const key = c.req.param("key");
    const body = await readBody(c, flagPatch);
    if (!body.ok) return body.response;
    const before = await db.featureFlag.findUnique({ where: { key } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const row = await db.$transaction(async (tx) => {
      const updated = await tx.featureFlag.update({
        where: { key },
        data: { ...body.data, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "flag.update",
        entity: "feature_flag",
        entityId: key,
        before,
        after: updated,
      });
      return updated;
    });
    await forgetFlags(redis);
    return c.json(flagView(row));
  });

  app.delete("/flags/:key", async (c) => {
    const key = c.req.param("key");
    const before = await db.featureFlag.findUnique({ where: { key } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      await tx.featureFlag.delete({ where: { key } });
      await audit(tx, {
        actorId: staff.id,
        action: "flag.delete",
        entity: "feature_flag",
        entityId: key,
        before,
      });
    });
    await forgetFlags(redis);
    return c.body(null, 204);
  });
}
