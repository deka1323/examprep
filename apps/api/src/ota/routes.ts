import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import type { Database } from "@examprep/db";
import { Hono } from "hono";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { liveForEveryone, offerFor, type UpdateRow } from "./select.ts";

/**
 * Over-the-air updates: our own server for the expo-updates protocol (version 1).
 *
 * Phones ask GET /updates on launch, download what is new in the background and start it the next
 * time the app opens. GitHub Actions publishes under /updates/publish with a token. Every body a
 * phone accepts was signed there with a key this server never sees, so somebody who gets into the
 * server can stop updates but not send code to students. Rollout and rollback are in the admin
 * panel (admin/ota.ts).
 */

const HASH = /^[A-Za-z0-9_-]{43}$/;
/** Largest file accepted (Nginx allows a little more on this path). */
const ASSET_MAX_BYTES = 30 * 1024 * 1024;
const COUNT_TTL = 60 * 24 * 3600;

export const countKeys = {
  running: (id: string) => `ota:running:${id}`,
  failed: (id: string) => `ota:failed:${id}`,
};

const rowSelect = {
  id: true,
  status: true,
  rolloutPct: true,
  manifest: true,
  signature: true,
  undoId: true,
  undoManifest: true,
  undoSignature: true,
  embeddedDirective: true,
  embeddedSignature: true,
} as const;

/** A runtime's recent updates, newest first. */
const updatesOf = (db: Database, runtimeVersion: string): Promise<UpdateRow[]> =>
  db.otaUpdate.findMany({
    where: { runtimeVersion },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: rowSelect,
  });

const asset = z
  .object({
    hash: z.string().regex(HASH),
    key: z.string().min(1),
    contentType: z.string().min(1),
    fileExtension: z.string().optional(),
    url: z.url(),
  })
  .strict();
const manifestSchema = z
  .object({
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    runtimeVersion: z.string().min(1).max(200),
    launchAsset: asset,
    assets: z.array(asset).max(2000),
    metadata: z.record(z.string(), z.string()),
    extra: z.record(z.string(), z.unknown()),
  })
  .strict();
const directiveSchema = z
  .object({
    type: z.literal("rollBackToEmbedded"),
    parameters: z.object({ commitTime: z.iso.datetime() }).strict(),
  })
  .strict();

/** A signed body: the exact text, parsed for checking. */
const signed = <S extends z.ZodType>(schema: S) =>
  z
    .object({ body: z.string().max(2_000_000), signature: z.string().min(1).max(4000) })
    .strict()
    .transform((value, ctx) => {
      let json: unknown;
      try {
        json = JSON.parse(value.body);
      } catch {
        ctx.addIssue({ code: "custom", message: "not JSON" });
        return z.NEVER;
      }
      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        ctx.addIssue({ code: "custom", message: z.prettifyError(parsed.error) });
        return z.NEVER;
      }
      return { ...value, parsed: parsed.data as z.infer<S> };
    });

const publishBody = z
  .object({
    message: z.string().trim().min(1).max(300),
    gitSha: z
      .string()
      .regex(/^[0-9a-f]{7,40}$/)
      .nullable(),
    rolloutPct: z.number().int().min(0).max(100),
    update: signed(manifestSchema),
    undo: signed(manifestSchema).nullable(),
    embedded: signed(directiveSchema),
  })
  .strict();

const runtimeBody = z
  .object({
    runtimeVersion: z.string().min(1).max(200),
    appVersion: z.string().min(1).max(40),
    build: z.number().int().min(1),
  })
  .strict();

const uuidOrNull = (value: string | undefined) => {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

export function createOtaRouter(deps: {
  db: Database;
  redis: Redis;
  logger: Logger;
  /** Shared with GitHub Actions; unset = publishing is off. */
  publishToken: string | undefined;
  /** How long a process may serve its copy of the updates. */
  cacheMs?: number;
}) {
  const { db, redis, logger } = deps;
  const cacheMs = deps.cacheMs ?? 15_000;
  const app = new Hono();

  // Every app start asks; a short copy per runtime keeps that off the database. The runtime
  // comes from the phone, so the number of copies is bounded.
  const cache = new Map<string, { rows: Promise<UpdateRow[]>; at: number }>();
  function cachedUpdates(runtimeVersion: string) {
    const hit = cache.get(runtimeVersion);
    if (hit && Date.now() - hit.at < cacheMs) return hit.rows;
    if (cache.size > 200) cache.clear();
    const rows = updatesOf(db, runtimeVersion);
    rows.catch(() => cache.delete(runtimeVersion));
    cache.set(runtimeVersion, { rows, at: Date.now() });
    return rows;
  }

  /** Counts phones per update (approximate, and only updates we know). */
  async function count(
    rows: UpdateRow[],
    clientId: string,
    current: string | null,
    failed: string[],
  ) {
    const known = new Set(rows.flatMap((u) => [u.id, u.undoId]));
    const keys = [
      ...(current && known.has(current) ? [countKeys.running(current)] : []),
      ...failed.filter((id) => known.has(id)).map(countKeys.failed),
    ];
    if (keys.length === 0) return;
    const pipeline = redis.pipeline();
    for (const key of keys) pipeline.pfadd(key, clientId).expire(key, COUNT_TTL);
    await pipeline.exec();
  }

  app.get("/", async (c) => {
    if (c.req.header("expo-protocol-version") !== "1")
      return c.json({ error: "UNSUPPORTED_PROTOCOL" }, 406);
    const runtimeVersion = c.req.header("expo-runtime-version");
    if (
      c.req.header("expo-platform") !== "android" ||
      !runtimeVersion ||
      runtimeVersion.length > 200
    )
      return c.json({ error: "UNSUPPORTED" }, 400);

    const rows = await cachedUpdates(runtimeVersion);
    const clientId = uuidOrNull(c.req.header("eas-client-id"));
    const current = uuidOrNull(c.req.header("expo-current-update-id"));
    const failed = (c.req.header("expo-recent-failed-update-ids") ?? "")
      .split(",")
      .slice(0, 20)
      .flatMap((id) => uuidOrNull(id.trim().replaceAll('"', "")) ?? []);
    if (clientId)
      await count(rows, clientId, current, failed).catch((error: unknown) =>
        logger.warn({ err: error }, "ota: could not count a phone"),
      );

    c.header("expo-protocol-version", "1");
    c.header("expo-sfv-version", "0");
    c.header("cache-control", "private, max-age=0");
    const offer = offerFor(rows, { clientId, failed });
    if (!offer || (offer.kind === "manifest" && offer.id === current)) return c.body(null, 204);

    const boundary = `ota-${randomUUID()}`;
    c.header("content-type", `multipart/mixed; boundary=${boundary}`);
    return c.body(
      [
        `--${boundary}`,
        `content-disposition: form-data; name="${offer.kind}"`,
        "content-type: application/json; charset=utf-8",
        `expo-signature: ${offer.signature}`,
        "",
        offer.body,
        `--${boundary}--`,
        "",
      ].join("\r\n"),
    );
  });

  app.get("/assets/:hash", async (c) => {
    const hash = c.req.param("hash");
    const row = HASH.test(hash) ? await db.otaAsset.findUnique({ where: { hash } }) : null;
    if (!row) return c.json({ error: "NOT_FOUND" }, 404);
    c.header("content-type", row.contentType);
    c.header("cache-control", "public, max-age=31536000, immutable");
    c.header("vary", "accept-encoding");
    if (!row.gzipped) return c.body(new Uint8Array(row.bytes));
    if (/\bgzip\b/.test(c.req.header("accept-encoding") ?? "")) {
      c.header("content-encoding", "gzip");
      return c.body(new Uint8Array(row.bytes));
    }
    return c.body(new Uint8Array(await promisify(gunzip)(row.bytes)));
  });

  // ---- Publishing (GitHub Actions) ---------------------------------------------------------------
  const digest = (value: string) => createHash("sha256").update(value).digest();
  app.use("/publish/*", async (c, next) => {
    if (!deps.publishToken) return c.json({ error: "PUBLISHING_OFF" }, 503);
    const bearer = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
    if (!timingSafeEqual(digest(bearer), digest(deps.publishToken)))
      return c.json({ error: "UNAUTHENTICATED" }, 401);
    await next();
  });

  /** A finished native build: from now on updates may target its fingerprint. */
  app.post("/publish/runtimes", async (c) => {
    const body = await readBody(c, runtimeBody);
    if (!body.ok) return body.response;
    const { runtimeVersion, ...data } = body.data;
    await db.otaRuntime.upsert({
      where: { runtimeVersion },
      create: { runtimeVersion, ...data },
      update: data,
    });
    return c.json({ ok: true });
  });

  /** Whether an installed app can take an update, and what is live now (to sign its way back). */
  app.get("/publish/runtimes/:runtime", async (c) => {
    const runtimeVersion = c.req.param("runtime");
    const runtime = await db.otaRuntime.findUnique({ where: { runtimeVersion } });
    if (!runtime) return c.json({ error: "UNKNOWN_RUNTIME" }, 404);
    const live = liveForEveryone(await updatesOf(db, runtimeVersion));
    return c.json({ live: live === null ? null : (JSON.parse(live) as unknown) });
  });

  app.post("/publish/assets/missing", async (c) => {
    const body = await readBody(
      c,
      z.object({ hashes: z.array(z.string().regex(HASH)).max(2000) }).strict(),
    );
    if (!body.ok) return body.response;
    const have = await db.otaAsset.findMany({
      where: { hash: { in: body.data.hashes } },
      select: { hash: true },
    });
    const known = new Set(have.map((a) => a.hash));
    return c.json({ missing: [...new Set(body.data.hashes)].filter((h) => !known.has(h)) });
  });

  app.put("/publish/assets/:hash", async (c) => {
    const hash = c.req.param("hash");
    const length = Number(c.req.header("content-length"));
    if (!(length > 0 && length <= ASSET_MAX_BYTES)) return c.json({ error: "TOO_LARGE" }, 413);
    const file = Buffer.from(await c.req.arrayBuffer());
    if (createHash("sha256").update(file).digest("base64url") !== hash)
      return c.json({ error: "HASH_MISMATCH" }, 422);
    // Pictures are compressed already; keep the smaller of the two.
    const packed = await promisify(gzip)(file, { level: 9 });
    const gzipped = packed.length < file.length * 0.95;
    await db.otaAsset.upsert({
      where: { hash },
      create: {
        hash,
        contentType: c.req.header("content-type") ?? "application/octet-stream",
        sizeBytes: file.length,
        gzipped,
        bytes: new Uint8Array(gzipped ? packed : file),
      },
      update: {},
    });
    return c.json({ ok: true, storedBytes: gzipped ? packed.length : file.length });
  });

  app.post("/publish/updates", async (c) => {
    const body = await readBody(c, publishBody);
    if (!body.ok) return body.response;
    const { update, undo, embedded, ...rest } = body.data;
    const { id, runtimeVersion } = update.parsed;
    const createdAt = new Date(update.parsed.createdAt);
    const refuse = (error: string, message: string) => c.json({ error, message }, 409);

    if (!(await db.otaRuntime.findUnique({ where: { runtimeVersion } })))
      return refuse(
        "UNKNOWN_RUNTIME",
        "no installed app can take this update; it needs a new build",
      );
    // Phones take the newest by these times: each way back must be newer than what it undoes.
    const undoAt = undo ? new Date(undo.parsed.createdAt) : createdAt;
    const embeddedAt = new Date(embedded.parsed.parameters.commitTime);
    if (undoAt < createdAt || (undo && +undoAt === +createdAt) || embeddedAt <= undoAt)
      return refuse("BAD_TIMES", "the ways back must be newer than the update");
    if (createdAt.getTime() > Date.now() + 5 * 60_000)
      return refuse("BAD_TIMES", "the update is dated in the future");
    if (undo && undo.parsed.runtimeVersion !== runtimeVersion)
      return refuse("BAD_UNDO", "the way back is for another runtime");

    const hashes = [
      ...new Set(
        [update.parsed, ...(undo ? [undo.parsed] : [])].flatMap((m) =>
          [m.launchAsset, ...m.assets].map((a) => a.hash),
        ),
      ),
    ];
    const have = await db.otaAsset.count({ where: { hash: { in: hashes } } });
    if (have !== hashes.length)
      return refuse("MISSING_ASSETS", `${hashes.length - have} files are not uploaded`);

    const result = await db.$transaction(async (tx) => {
      // One publish or admin change at a time per runtime.
      await tx.$queryRaw`SELECT 1 FROM ota_runtimes WHERE runtime_version = ${runtimeVersion} FOR UPDATE`;
      const rows = await tx.otaUpdate.findMany({
        where: { runtimeVersion },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { ...rowSelect, createdAt: true },
      });
      // The newest ways back are dated up to two seconds after their update.
      if (rows[0] && createdAt.getTime() <= rows[0].createdAt.getTime() + 2000) return "OLDER";
      const live = liveForEveryone(rows);
      const liveFile = live ? manifestSchema.parse(JSON.parse(live)).launchAsset.hash : null;
      if (liveFile !== (undo?.parsed.launchAsset.hash ?? null)) return "STALE_UNDO";
      await tx.otaUpdate.create({
        data: {
          id,
          runtimeVersion,
          ...rest,
          manifest: update.body,
          signature: update.signature,
          undoId: undo?.parsed.id ?? null,
          undoManifest: undo?.body ?? null,
          undoSignature: undo?.signature ?? null,
          embeddedDirective: embedded.body,
          embeddedSignature: embedded.signature,
          assetHashes: hashes,
          createdAt,
        },
      });
      await tx.auditLog.create({
        data: {
          actorType: "pipeline",
          action: "ota.publish",
          entity: "ota_updates",
          entityId: id,
          after: { runtimeVersion, ...rest },
        },
      });
      return "OK";
    });
    if (result === "OLDER") return refuse("OLDER", "a newer update is already published");
    if (result === "STALE_UNDO")
      return refuse("STALE_UNDO", "the live update changed while publishing; run it again");
    cache.delete(runtimeVersion);
    return c.json({ id }, 201);
  });

  return app;
}
