import type { Database } from "@examprep/db";
import { z } from "zod";

/**
 * Android releases (app_releases), as the app sees them:
 *  - `minSupportedBuild` of the newest release is the gate: older builds get 426 and a
 *    "please update" screen;
 *  - the newest release is what the app offers as "a new version is available";
 *  - each release's notes (English and Assamese) are the "What's new" sheet after an update.
 * Record a release in the admin panel once its Play rollout reaches everyone, not before: until
 * then Play may have nothing to offer the students the app asks to update.
 */

export interface ReleaseNotes {
  build: number;
  version: string;
  notesEn: string | null;
  notesAs: string | null;
}

export interface AppMeta {
  minSupportedBuild: number | null;
  /** The newest release (null before the first one is recorded). */
  latest: { build: number; version: string } | null;
  /** Notes of the releases after `since`, up to the asking build, newest first. */
  whatsNew: ReleaseNotes[];
}

/** How the admin panel writes a release. */
export const releaseInput = z
  .object({
    build: z.number().int().min(1).max(2_100_000_000),
    version: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+$/, "a version like 1.4.0"),
    minSupportedBuild: z.number().int().min(1),
    notesEn: z.string().trim().max(1000).nullable(),
    notesAs: z.string().trim().max(1000).nullable(),
  })
  .strict()
  .refine((r) => r.minSupportedBuild <= r.build, {
    message: "the minimum supported build can't be above the release's own build",
    path: ["minSupportedBuild"],
  });

const KEPT = 30;
const WHATS_NEW_MAX = 5;

/**
 * The recent releases, read at most once a minute per process (every /v1 request checks the
 * minimum build). `forget` drops the copy after an admin change, so this process sees it at once.
 */
export function releaseCache(db: Database, ttlMs = 60_000) {
  let cached: { rows: ReleaseNotes[]; min: number | null; at: number } | undefined;

  async function load() {
    if (cached && Date.now() - cached.at < ttlMs) return cached;
    const rows = await db.appRelease.findMany({
      orderBy: { build: "desc" },
      take: KEPT,
      select: { build: true, version: true, minSupportedBuild: true, notesEn: true, notesAs: true },
    });
    cached = {
      rows: rows.map(({ minSupportedBuild: _, ...notes }) => notes),
      min: rows[0]?.minSupportedBuild ?? null,
      at: Date.now(),
    };
    return cached;
  }

  return {
    async minSupportedBuild(): Promise<number | null> {
      return (await load()).min;
    },
    async meta(build: number | null, since: number | null): Promise<AppMeta> {
      const { rows, min } = await load();
      const latest = rows[0] ? { build: rows[0].build, version: rows[0].version } : null;
      const whatsNew =
        build === null || since === null
          ? []
          : rows
              .filter((r) => r.build > since && r.build <= build && (r.notesEn || r.notesAs))
              .slice(0, WHATS_NEW_MAX);
      return { minSupportedBuild: min, latest, whatsNew };
    },
    forget() {
      cached = undefined;
    },
  };
}

export type ReleaseCache = ReturnType<typeof releaseCache>;
