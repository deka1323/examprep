import { createHash } from "node:crypto";

import type { Database } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "./redis.ts";

/**
 * Feature flags: a feature ships in a build switched off, and is switched on from the admin
 * panel once enough students have that build — for everyone at once, for a share of students,
 * for Pro or Basic only, or for named testers first. Switching it off again needs no release.
 *
 * A flag is on for a student when it is enabled and
 *  - their build is at least `minAppBuild` (older builds don't have the code), and
 *  - they are a named tester, or they are in the audience and in the rollout share.
 * The share is stable per student: the same students stay in as it grows from 10% to 50%.
 */

export const FLAG_KEY = /^[a-z][a-z0-9_]{1,62}$/;

export const flagRules = z
  .object({
    /** Share of students who get it, 0–100. */
    rolloutPct: z.number().int().min(0).max(100),
    /** Builds below this never get it (they don't have the code). */
    minAppBuild: z.number().int().min(1).nullable(),
    audience: z.enum(["ALL", "PRO", "BASIC"]),
    /** Testers who get it whatever the share and audience (still subject to the build). */
    userIds: z.array(z.uuid()).max(100),
  })
  .strict();
export type FlagRules = z.infer<typeof flagRules>;

export const DEFAULT_RULES: FlagRules = {
  rolloutPct: 100,
  minAppBuild: null,
  audience: "ALL",
  userIds: [],
};

/** Stored rules over the defaults; anything unreadable counts as the defaults. */
export function rulesWithDefaults(value: unknown): FlagRules {
  const stored = value && typeof value === "object" ? value : {};
  const parsed = flagRules.safeParse({ ...DEFAULT_RULES, ...stored });
  return parsed.success ? parsed.data : DEFAULT_RULES;
}

export interface Flag {
  key: string;
  enabled: boolean;
  rules: FlagRules;
}

/** The student's place in a flag's rollout, 0–99, the same on every request. */
export function bucketOf(key: string, userId: string): number {
  return createHash("sha256").update(`${key}:${userId}`).digest().readUInt32BE(0) % 100;
}

export function flagOn(
  flag: Flag,
  who: { userId: string; build: number | null; isPro: boolean },
): boolean {
  if (!flag.enabled) return false;
  const { rules } = flag;
  // No build header: the web preview in development, which always runs the newest code.
  if (rules.minAppBuild !== null && who.build !== null && who.build < rules.minAppBuild) {
    return false;
  }
  if (rules.userIds.includes(who.userId)) return true;
  if (rules.audience === "PRO" && !who.isPro) return false;
  if (rules.audience === "BASIC" && who.isPro) return false;
  return bucketOf(flag.key, who.userId) < rules.rolloutPct;
}

const CACHE = "config:flags";

/** Every flag, cached in Redis for a minute. */
export async function readFlags(db: Database, redis: Redis): Promise<Flag[]> {
  const cached = await redis.get(CACHE).catch(() => null);
  if (cached) return JSON.parse(cached) as Flag[];
  const rows = await db.featureFlag.findMany({ select: { key: true, enabled: true, rules: true } });
  const flags = rows.map((r) => ({
    key: r.key,
    enabled: r.enabled,
    rules: rulesWithDefaults(r.rules),
  }));
  await redis.set(CACHE, JSON.stringify(flags), "EX", 60).catch(() => undefined);
  return flags;
}

export async function forgetFlags(redis: Redis) {
  await redis.del(CACHE);
}
