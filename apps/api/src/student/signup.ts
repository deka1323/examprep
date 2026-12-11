import { createHmac } from "node:crypto";

import type { Database } from "@examprep/db";
import type { MiddlewareHandler } from "hono";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { DataKey } from "../billing/secrets.ts";
import type { Redis } from "../redis.ts";
import type { Student, StudentApp, StudentEnv } from "./context.ts";
import { istDate } from "./learning.ts";

/**
 * Sign-up for guests, without hurting the first days:
 *  - for the first `softAfterActiveDays` days of practice, nothing is asked;
 *  - after that, the app may ask at good moments (a streak, a test result, a card on Home), at
 *    most once a day and not again for `snoozeDays` after "Not now" (the app keeps that count);
 *  - after `requireAfterActiveDays` days of practice, starting anything new needs an account.
 *    Answers already given still save, so nothing a guest did is lost.
 * Days are counted across every account on the same phone, so reinstalling doesn't reset them.
 * Editable in the admin panel (app_config "signup").
 */
export const signupConfig = z
  .object({
    enabled: z.boolean(),
    softAfterActiveDays: z.number().int().min(0).max(60),
    snoozeDays: z.number().int().min(1).max(30),
    /** null = never required. */
    requireAfterActiveDays: z.number().int().min(1).max(365).nullable(),
  })
  .strict();
export type SignupConfig = z.infer<typeof signupConfig>;

export const DEFAULT_SIGNUP: SignupConfig = {
  enabled: true,
  softAfterActiveDays: 2,
  snoozeDays: 3,
  requireAfterActiveDays: 7,
};

const CONFIG_KEY = "signup";
const CONFIG_CACHE = "config:signup";

export function signupWithDefaults(value: unknown): SignupConfig {
  const stored = value && typeof value === "object" ? value : {};
  const parsed = signupConfig.safeParse({ ...DEFAULT_SIGNUP, ...stored });
  return parsed.success ? parsed.data : DEFAULT_SIGNUP;
}

export async function readSignupConfig(db: Database, redis: Redis): Promise<SignupConfig> {
  const cached = await redis.get(CONFIG_CACHE).catch(() => null);
  if (cached) return JSON.parse(cached) as SignupConfig;
  const row = await db.appConfig.findUnique({ where: { key: CONFIG_KEY } });
  const value = signupWithDefaults(row?.value);
  await redis.set(CONFIG_CACHE, JSON.stringify(value), "EX", 60).catch(() => undefined);
  return value;
}

export async function forgetSignupConfig(redis: Redis) {
  await redis.del(CONFIG_CACHE);
}

export interface SignupStatus {
  signedUp: boolean;
  /** Days with practice before today, across this phone's accounts. */
  activeDays: number;
  /** The app may ask (soft, dismissible). */
  ask: boolean;
  /** Starting anything new needs an account. */
  required: boolean;
  snoozeDays: number;
  /** Practice days left before sign-up is required (null: never required). */
  daysLeft: number | null;
}

/** What the config says for a guest with this many active days (before today). */
export function signupRules(config: SignupConfig, activeDays: number) {
  const limit = config.enabled ? config.requireAfterActiveDays : null;
  return {
    ask: config.enabled && activeDays >= config.softAfterActiveDays,
    required: limit !== null && activeDays >= limit,
    daysLeft: limit === null ? null : Math.max(0, limit - activeDays),
  };
}

/** The Android ID, keyed and hashed: never stored as is. Junk values are ignored. */
export function deviceHashOf(key: DataKey, raw: string | undefined | null): string | null {
  const id = raw?.trim();
  if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id) || /^0+$/.test(id)) return null;
  return createHmac("sha256", key).update(`device:${id}`).digest("hex");
}

/** Days with practice before today, for this account and every account seen on its phones. */
async function activeDaysOf(db: Database, userId: string, today: string): Promise<number> {
  const rows = await db.$queryRaw<Array<{ days: bigint }>>`
    SELECT count(DISTINCT du.date) AS days
      FROM daily_usage du
     WHERE du.questions_answered > 0
       AND du.date < ${today}::date
       AND du.user_id IN (
             SELECT ${userId}::uuid
             UNION
             SELECT other.user_id
               FROM student_devices mine
               JOIN student_devices other ON other.device_hash = mine.device_hash
              WHERE mine.user_id = ${userId}::uuid)`;
  return Number(rows[0]?.days ?? 0);
}

const statusKey = (userId: string, today: string) => `signup:${userId}:${today}`;

export async function signupStatus(
  db: Database,
  redis: Redis,
  student: Student,
  now = new Date(),
): Promise<SignupStatus> {
  const config = await readSignupConfig(db, redis);
  if (!student.isAnonymous)
    return {
      signedUp: true,
      activeDays: 0,
      ask: false,
      required: false,
      snoozeDays: config.snoozeDays,
      daysLeft: null,
    };
  const today = istDate(now);
  const key = statusKey(student.id, today);
  const cached = await redis.get(key).catch(() => null);
  const activeDays = cached === null ? await activeDaysOf(db, student.id, today) : Number(cached);
  // Today's practice doesn't change the count until tomorrow, so a day's cache is exact.
  if (cached === null)
    await redis.set(key, String(activeDays), "EX", 86_400).catch(() => undefined);
  return {
    signedUp: false,
    activeDays,
    snoozeDays: config.snoozeDays,
    ...signupRules(config, activeDays),
  };
}

/** Requests that start something new. Answers to what's already started still go through. */
const STARTS: Array<[method: string, path: RegExp]> = [
  ["POST", /^\/practice$/],
  ["POST", /^\/packs$/],
  ["POST", /^\/revision$/],
  ["POST", /^\/study\/start$/],
  ["POST", /^\/feed$/],
  ["POST", /^\/live$/],
  ["POST", /^\/challenges$/],
  ["POST", /^\/groups(\/join)?$/],
  ["POST", /^\/tests\/[^/]+\/start$/],
  ["GET", /^\/daily-quiz$/],
];

export function isStart(method: string, path: string): boolean {
  return STARTS.some(([m, re]) => m === method && re.test(path));
}

/**
 * Runs after the session check: notes the phone (once a day per account) and, for a guest past
 * the free days, refuses to start anything new with 403 SIGNUP_REQUIRED.
 */
export function signupGate({
  db,
  redis,
  key,
}: {
  db: Database;
  redis: Redis;
  key: DataKey;
}): MiddlewareHandler<StudentEnv> {
  return async (c, next) => {
    const student = c.get("student");
    const device = deviceHashOf(key, c.req.header("x-device-id"));
    if (device) {
      const fresh = await redis
        .set(`device:${student.id}:${device}`, "1", "EX", 86_400, "NX")
        .catch(() => "OK");
      if (fresh === "OK") {
        await db.studentDevice.upsert({
          where: { userId_deviceHash: { userId: student.id, deviceHash: device } },
          create: { userId: student.id, deviceHash: device },
          update: { lastSeenAt: new Date() },
        });
        // A new phone for this account can change its count.
        await redis.del(statusKey(student.id, istDate(new Date()))).catch(() => undefined);
      }
    }
    if (student.isAnonymous && isStart(c.req.method, c.req.path.replace(/^\/v1/, ""))) {
      const status = await signupStatus(db, redis, student);
      if (status.required)
        return c.json(
          { error: "SIGNUP_REQUIRED", message: "Sign up (free) to keep practising." },
          403,
        );
    }
    await next();
  };
}

const promptBody = z
  .object({
    moment: z.enum(["HOME_CARD", "STREAK", "TEST_RESULT", "REQUIRED"]),
    action: z.enum(["SHOWN", "DISMISSED", "ACCEPTED"]),
  })
  .strict();

export function registerSignup(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  /** Whether to ask this guest to sign up, and whether it's required yet. */
  app.get("/signup-status", async (c) => c.json(await signupStatus(db, redis, c.get("student"))));

  /** What a guest did with a sign-up ask (to see which moments work). */
  app.post("/signup-prompts", async (c) => {
    const body = await readBody(c, promptBody);
    if (!body.ok) return body.response;
    const student = c.get("student");
    if (!student.isAnonymous) return c.body(null, 204);
    await db.signupPrompt.create({ data: { userId: student.id, ...body.data } });
    return c.body(null, 204);
  });
}
