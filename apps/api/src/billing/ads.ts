import { createVerify } from "node:crypto";

import type { Database, Prisma } from "@examprep/db";
import { z } from "zod";

import { istDate } from "../student/learning.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";

/**
 * Ads for Basic students, through Google AdMob. The rules keep study calm:
 *  - never during questions, note reading, revision or a live quiz;
 *  - small banners only on browse screens (Home, lists);
 *  - a full-screen ad only after a finished set, at most one per `afterSetMinGapMinutes` and
 *    `afterSetPerDay` a day, muted;
 *  - after `sessionBreakMinutes` of continuous use, one longer ad as a break;
 *  - a rewarded ad the student chooses adds `rewardedQuestions` daily questions, at most
 *    `rewardedPerDay` times a day. AdMob confirms each one to the server (server-side
 *    verification), so the app can't award itself questions.
 * Everything is in app_config "ads", edited in the admin panel; Pro never sees an ad.
 */

export const PLACEMENTS = [
  "HOME_BANNER",
  "LIST_BANNER",
  "AFTER_SET",
  "SESSION_BREAK",
  "REWARDED",
] as const;
export type Placement = (typeof PLACEMENTS)[number];

const unitId = z
  .string()
  .regex(/^ca-app-pub-\d{16}\/\d{10}$/, "an AdMob ad unit id: ca-app-pub-…/…")
  .nullable();

export const adsConfig = z
  .object({
    /** The master switch. */
    enabled: z.boolean(),
    /** Google's test ads (always use these in development and internal testing). */
    testMode: z.boolean(),
    units: z.object({ banner: unitId, interstitial: unitId, rewarded: unitId }).strict(),
    placements: z
      .object({
        HOME_BANNER: z.boolean(),
        LIST_BANNER: z.boolean(),
        AFTER_SET: z.boolean(),
        SESSION_BREAK: z.boolean(),
        REWARDED: z.boolean(),
      })
      .strict(),
    afterSetMinGapMinutes: z.number().int().min(3).max(240),
    afterSetPerDay: z.number().int().min(0).max(20),
    sessionBreakMinutes: z.number().int().min(20).max(240),
    rewardedPerDay: z.number().int().min(0).max(10),
    rewardedQuestions: z.number().int().min(1).max(50),
  })
  .strict();
export type AdsConfig = z.infer<typeof adsConfig>;

export const DEFAULT_ADS: AdsConfig = {
  enabled: false,
  testMode: true,
  units: { banner: null, interstitial: null, rewarded: null },
  placements: {
    HOME_BANNER: true,
    LIST_BANNER: true,
    AFTER_SET: true,
    SESSION_BREAK: true,
    REWARDED: true,
  },
  afterSetMinGapMinutes: 10,
  afterSetPerDay: 5,
  sessionBreakMinutes: 45,
  rewardedPerDay: 2,
  rewardedQuestions: 5,
};

const CONFIG_KEY = "ads";
const CONFIG_CACHE = "config:ads";

/** The stored config over the defaults (a field added later gets its default). */
export function adsWithDefaults(value: unknown): AdsConfig {
  const stored = (value && typeof value === "object" ? value : {}) as Partial<AdsConfig>;
  const merged = {
    ...DEFAULT_ADS,
    ...stored,
    units: { ...DEFAULT_ADS.units, ...stored.units },
    placements: { ...DEFAULT_ADS.placements, ...stored.placements },
  };
  const parsed = adsConfig.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_ADS;
}

export async function readAds(db: Database, redis: Redis): Promise<AdsConfig> {
  const cached = await redis.get(CONFIG_CACHE).catch(() => null);
  if (cached) return JSON.parse(cached) as AdsConfig;
  const row = await db.appConfig.findUnique({ where: { key: CONFIG_KEY } });
  const value = adsWithDefaults(row?.value);
  await redis.set(CONFIG_CACHE, JSON.stringify(value), "EX", 60).catch(() => undefined);
  return value;
}

export async function forgetAds(redis: Redis) {
  await redis.del(CONFIG_CACHE);
}

export const ADS_CONFIG_KEY = CONFIG_KEY;

// ---- Daily counts ------------------------------------------------------------------------------

export const AD_EVENTS = ["REQUESTED", "SHOWN", "CLICKED", "FAILED", "REWARDED"] as const;
export type AdEvent = (typeof AD_EVENTS)[number];

/**
 * Adds the app's ad events to the day's counts. Unique students per day are counted in Redis
 * (HyperLogLog, a few KB a key) and copied to the row, so no per-student ad history is stored.
 */
export async function recordAdEvents(
  db: Database,
  redis: Redis,
  userId: string,
  events: Array<{ placement: Placement; event: AdEvent; n: number }>,
  now = new Date(),
) {
  const day = istDate(now);
  const date = new Date(`${day}T00:00:00Z`);
  for (const { placement, event, n } of events) {
    const key = `ads:users:${day}:${placement}:${event}`;
    let users = 0;
    try {
      await redis.pfadd(key, userId);
      await redis.expire(key, 3 * 86_400);
      users = await redis.pfcount(key);
    } catch {
      // Counts still go in; only the unique-student figure is skipped.
    }
    await db.$executeRaw`
      INSERT INTO ad_daily_stats (date, placement, event, count, users)
      VALUES (${date}::date, ${placement}, ${event}::"AdEventKind", ${n}, ${users})
      ON CONFLICT (date, placement, event) DO UPDATE
        SET count = ad_daily_stats.count + EXCLUDED.count,
            users = GREATEST(ad_daily_stats.users, EXCLUDED.users)`;
  }
}

// ---- Rewarded ads: AdMob server-side verification --------------------------------------------

const VERIFIER_KEYS = "https://www.gstatic.com/admob/reward/verifier-keys.json";

export type FetchKeys = () => Promise<Map<string, string>>;

/** Google's public keys for reward callbacks (key id → PEM), cached for a day. */
export function googleRewardKeys(): FetchKeys {
  let cache: { at: number; keys: Map<string, string> } | null = null;
  return async () => {
    if (cache && Date.now() - cache.at < 86_400_000) return cache.keys;
    const response = await fetch(VERIFIER_KEYS);
    if (!response.ok) throw new Error(`verifier keys: ${response.status}`);
    const body = (await response.json()) as { keys: Array<{ keyId: number; pem: string }> };
    const keys = new Map(body.keys.map((k) => [String(k.keyId), k.pem]));
    cache = { at: Date.now(), keys };
    return keys;
  };
}

/**
 * Checks a reward callback's signature. AdMob signs the query string up to `&signature=`
 * (ECDSA P-256, SHA-256, web-safe base64 DER); `signature` and `key_id` are always last.
 */
export async function verifyRewardCallback(rawQuery: string, keys: FetchKeys): Promise<boolean> {
  const at = rawQuery.indexOf("&signature=");
  if (at < 0) return false;
  const message = rawQuery.slice(0, at);
  const params = new URLSearchParams(rawQuery.slice(at + 1));
  const signature = params.get("signature");
  const keyId = params.get("key_id");
  if (!signature || !keyId) return false;
  const pem = (await keys()).get(keyId);
  if (!pem) return false;
  const verifier = createVerify("SHA256");
  verifier.update(message);
  return verifier.verify(pem, Buffer.from(signature, "base64url"));
}

/**
 * Applies a verified reward: once per AdMob transaction, at most `rewardedPerDay` a day, each
 * adding `rewardedQuestions` to today's free questions. Returns whether it counted.
 */
export async function grantReward(
  db: Database,
  redis: Redis,
  reward: { userId: string; transactionId: string; adUnitId: string; rewardType: string },
  logger: Logger,
  now = new Date(),
): Promise<"GRANTED" | "DUPLICATE" | "DAILY_CAP" | "UNKNOWN_USER"> {
  const config = await readAds(db, redis);
  const date = new Date(`${istDate(now)}T00:00:00Z`);
  const user = await db.user.findUnique({ where: { id: reward.userId }, select: { id: true } });
  if (!user) return "UNKNOWN_USER";
  try {
    return await db.$transaction(async (tx: Prisma.TransactionClient) => {
      const today = await tx.adRewardGrant.count({
        where: {
          userId: reward.userId,
          createdAt: { gte: new Date(date.getTime() - 5.5 * 3_600_000) },
        },
      });
      if (today >= config.rewardedPerDay) return "DAILY_CAP" as const;
      await tx.adRewardGrant.create({
        data: {
          userId: reward.userId,
          transactionId: reward.transactionId,
          adUnitId: reward.adUnitId,
          rewardType: reward.rewardType,
          rewardAmount: config.rewardedQuestions,
        },
      });
      await tx.dailyUsage.upsert({
        where: { userId_date: { userId: reward.userId, date } },
        create: { userId: reward.userId, date, rewardedUnlocks: config.rewardedQuestions },
        update: { rewardedUnlocks: { increment: config.rewardedQuestions } },
      });
      return "GRANTED" as const;
    });
  } catch (error) {
    // The transaction id is unique: AdMob retried a callback we already applied.
    if ((error as { code?: string }).code === "P2002") return "DUPLICATE";
    logger.error({ err: error }, "ads: reward failed");
    throw error;
  }
}
