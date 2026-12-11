import type { Database } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "../redis.ts";
import { istDate } from "../student/learning.ts";

/**
 * What each plan tier may do. Read from remote config (`app_config` key "tiers", editable in the
 * admin panel) so limits change without a release; these defaults apply until it is set.
 *
 * Two plans are sold: Basic (the FREE tier, with ads) and Pro (everything, for all exams, until
 * the exams are over). BASIC is a tier from earlier plans that is no longer sold; it is kept so old
 * grants keep working, and gets the same as Pro.
 */
export type Tier = "FREE" | "BASIC" | "PRO";
const TIER_RANK: Record<Tier, number> = { FREE: 0, BASIC: 1, PRO: 2 };

const count = z.number().int().min(0).nullable();
const limits = z
  .object({
    /** Daily practice questions a day (null = unlimited). */
    dailyQuestions: z.number().int().min(1).nullable(),
    /** Study: questions of one topic per subject only (the student's free topic). */
    studyOneTopic: z.boolean(),
    /** Notes: one subject only (the student's free subject). */
    notesOneSubject: z.boolean(),
    /** Days before the free topic or subject may be changed again. */
    switchAfterDays: z.number().int().min(0).max(365),
    /** Mock tests (full, sectional and mini). Previous-year papers are open to everyone. */
    mockTests: z.boolean(),
    /** The progress analysis. */
    progress: z.boolean(),
    /** Quizzes (live and challenges) the student may create a day and a week… */
    quizCreatesPerDay: count,
    quizCreatesPerWeek: count,
    /** …and take part in a week, their own included (null = no limit). */
    quizzesPerWeek: count,
    /** Ads in the app. */
    ads: z.boolean(),
  })
  .strict();
export type TierLimits = z.infer<typeof limits>;

export const tierConfig = z.object({ FREE: limits, BASIC: limits, PRO: limits }).strict();
export type TierConfig = z.infer<typeof tierConfig>;

const UNLIMITED: TierLimits = {
  dailyQuestions: null,
  studyOneTopic: false,
  notesOneSubject: false,
  switchAfterDays: 30,
  mockTests: true,
  progress: true,
  quizCreatesPerDay: null,
  quizCreatesPerWeek: null,
  quizzesPerWeek: null,
  ads: false,
};

export const DEFAULT_TIERS: TierConfig = {
  FREE: {
    dailyQuestions: 15,
    studyOneTopic: true,
    notesOneSubject: true,
    switchAfterDays: 30,
    mockTests: false,
    progress: false,
    quizCreatesPerDay: 1,
    quizCreatesPerWeek: 3,
    quizzesPerWeek: 7,
    ads: true,
  },
  BASIC: UNLIMITED,
  PRO: UNLIMITED,
};

/** A stored config, with any missing (or older) fields filled from the defaults. */
function withDefaults(value: unknown): TierConfig {
  const stored = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const merged = Object.fromEntries(
    (Object.keys(DEFAULT_TIERS) as Tier[]).map((tier) => {
      const own = stored[tier];
      const fields = own && typeof own === "object" ? (own as Record<string, unknown>) : {};
      const known = Object.fromEntries(
        Object.entries(fields).filter(([k]) => k in DEFAULT_TIERS[tier]),
      );
      return [tier, { ...DEFAULT_TIERS[tier], ...known }];
    }),
  );
  const parsed = tierConfig.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_TIERS;
}

const CONFIG_KEY = "tiers";
const CONFIG_CACHE = "config:tiers";

/** The tier limits in force (cached for a minute; a bad stored value falls back to defaults). */
export async function readTiers(db: Database, redis: Redis): Promise<TierConfig> {
  const cached = await redis.get(CONFIG_CACHE).catch(() => null);
  if (cached) return JSON.parse(cached) as TierConfig;
  const row = await db.appConfig.findUnique({ where: { key: CONFIG_KEY } });
  const value = withDefaults(row?.value);
  await redis.set(CONFIG_CACHE, JSON.stringify(value), "EX", 60).catch(() => undefined);
  return value;
}

export { withDefaults as tiersWithDefaults };

export async function forgetTiers(redis: Redis) {
  await redis.del(CONFIG_CACHE);
}

/** One active right to a tier: for one paper, or all of them when `paperId` is null. */
export interface Grant {
  tier: Exclude<Tier, "FREE">;
  paperId: string | null;
  endsAt: string;
}

/** The best tier the grants give for a paper (any paper when `paperId` is omitted). */
export function tierOf(grants: Grant[], now: Date, paperId?: string | null): Tier {
  let best: Tier = "FREE";
  for (const g of grants) {
    if (Date.parse(g.endsAt) <= now.getTime()) continue;
    if (paperId && g.paperId && g.paperId !== paperId) continue;
    if (TIER_RANK[g.tier] > TIER_RANK[best]) best = g.tier;
  }
  return best;
}

const accessKey = (userId: string) => `access:${userId}`;
const ACCESS_TTL_S = 300;

/**
 * A student's active grants. Read on most requests, so cached in Redis for five minutes (or
 * until the first one ends); every change to a student's entitlements calls `forgetAccess`.
 */
export async function grantsOf(
  db: Database,
  redis: Redis,
  userId: string,
  now = new Date(),
): Promise<Grant[]> {
  const cached = await redis.get(accessKey(userId)).catch(() => null);
  if (cached) return JSON.parse(cached) as Grant[];
  const rows = await db.entitlement.findMany({
    where: { userId, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } },
    select: { tier: true, examPaperId: true, endsAt: true },
  });
  const grants: Grant[] = rows.map((r) => ({
    tier: r.tier,
    paperId: r.examPaperId,
    endsAt: r.endsAt.toISOString(),
  }));
  const firstEnd = Math.min(...rows.map((r) => r.endsAt.getTime() - now.getTime()));
  const ttl = Math.max(1, Math.min(ACCESS_TTL_S, Math.floor(firstEnd / 1000)));
  await redis.set(accessKey(userId), JSON.stringify(grants), "EX", ttl).catch(() => undefined);
  return grants;
}

export async function forgetAccess(redis: Redis, userId: string) {
  await redis.del(accessKey(userId));
}

/** The tier and its limits for a student, for one paper or in general. */
export async function accessOf(
  db: Database,
  redis: Redis,
  userId: string,
  paperId?: string | null,
  now = new Date(),
) {
  const [grants, tiers] = await Promise.all([
    grantsOf(db, redis, userId, now),
    readTiers(db, redis),
  ]);
  const tier = tierOf(grants, now, paperId);
  return { tier, limits: tiers[tier], grants };
}

/**
 * The day's practice target shown as "X of Y today": the plan's daily limit when it has one
 * (Basic), lowered if the student chose a smaller goal; with no limit (Pro), their own goal.
 */
export function dailyGoalFor(limits: TierLimits, ownGoal: number | null | undefined): number {
  const own = ownGoal ?? 30;
  return limits.dailyQuestions === null ? own : Math.min(own, limits.dailyQuestions);
}

/**
 * How many practice questions a student may still take today. `remaining` is null when their
 * tier has no daily limit. Every answer counts (the daily quiz included), but starting the daily
 * quiz is never blocked.
 */
export async function practiceAllowance(
  db: Database,
  redis: Redis,
  userId: string,
  paperId: string | null,
  now = new Date(),
) {
  const { tier, limits } = await accessOf(db, redis, userId, paperId, now);
  if (limits.dailyQuestions === null) return { tier, limit: null, used: 0, remaining: null };
  const today = new Date(`${istDate(now)}T00:00:00Z`);
  const usage = await db.dailyUsage.findUnique({
    where: { userId_date: { userId, date: today } },
    select: { questionsAnswered: true, rewardedUnlocks: true },
  });
  const used = usage?.questionsAnswered ?? 0;
  // Rewarded ads the student watched today add their questions to the day's allowance.
  const limit = limits.dailyQuestions + (usage?.rewardedUnlocks ?? 0);
  return {
    tier,
    limit,
    used,
    remaining: Math.max(0, limit - used),
  };
}
