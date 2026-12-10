import type { Database, FreeChoiceKind } from "@examprep/db";
import type { Context } from "hono";

import { daysBefore, weekStart } from "../student/fitness-rules.ts";
import { istDate } from "../student/learning.ts";
import type { TierLimits } from "./access.ts";

/**
 * The Basic plan's limits, applied by the routes: which free topic and notes subject a student
 * uses, and how many quizzes they create and take. Anything Pro-only answers 402 PRO_REQUIRED,
 * which the app turns into the "This is in Pro" sheet.
 */

export type ProFeature =
  "MOCK_TESTS" | "PROGRESS" | "STUDY_TOPIC" | "NOTES_SUBJECT" | "QUIZ_LIMIT" | "DAILY_LIMIT";

export function proRequired(c: Context, feature: ProFeature, detail: Record<string, unknown> = {}) {
  return c.json({ error: "PRO_REQUIRED", feature, ...detail }, 402);
}

// ---- Free choices: one Study topic per subject, one notes subject --------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FreeChoiceView {
  choiceId: string;
  chosenAt: Date;
  /** When the student may switch to another one (now or earlier: they may switch already). */
  switchAt: Date;
}

export async function freeChoices(
  db: Database,
  userId: string,
  kind: FreeChoiceKind,
  limits: TierLimits,
): Promise<Map<string, FreeChoiceView>> {
  const rows = await db.freeChoice.findMany({
    where: { userId, kind },
    select: { scope: true, choiceId: true, chosenAt: true },
  });
  return new Map(
    rows.map((r) => [
      r.scope,
      {
        choiceId: r.choiceId,
        chosenAt: r.chosenAt,
        switchAt: new Date(r.chosenAt.getTime() + limits.switchAfterDays * DAY_MS),
      },
    ]),
  );
}

export type UseChoice =
  | { ok: true; switched: boolean }
  | { ok: false; current: string; switchAt: Date; canSwitch: boolean };

/**
 * Uses `wanted` as the free choice for `scope`. The first one is taken at once; a different one
 * only with `switchTo` once the waiting time is over (the app asks the student first).
 */
export async function useFreeChoice(
  db: Database,
  input: {
    userId: string;
    kind: FreeChoiceKind;
    scope: string;
    wanted: string;
    switchTo: boolean;
    limits: TierLimits;
  },
  now = new Date(),
): Promise<UseChoice> {
  const key = { userId: input.userId, kind: input.kind, scope: input.scope };
  await db.freeChoice.createMany({
    data: [{ ...key, choiceId: input.wanted, chosenAt: now }],
    skipDuplicates: true,
  });
  const row = await db.freeChoice.findUniqueOrThrow({
    where: { userId_kind_scope: key },
    select: { choiceId: true, chosenAt: true },
  });
  if (row.choiceId === input.wanted) return { ok: true, switched: false };
  const switchAt = new Date(row.chosenAt.getTime() + input.limits.switchAfterDays * DAY_MS);
  const canSwitch = switchAt <= now;
  if (!canSwitch || !input.switchTo)
    return { ok: false, current: row.choiceId, switchAt, canSwitch };
  // Only switch the row we read, so two taps at once can't both switch.
  const updated = await db.freeChoice.updateMany({
    where: { ...key, choiceId: row.choiceId, chosenAt: row.chosenAt },
    data: { choiceId: input.wanted, chosenAt: now },
  });
  return updated.count
    ? { ok: true, switched: true }
    : { ok: false, current: row.choiceId, switchAt, canSwitch: false };
}

// ---- Quizzes -----------------------------------------------------------------------------------

export interface QuizUsage {
  createdToday: number;
  createdThisWeek: number;
  /** Created plus joined (others' live quizzes and challenges) this week. */
  takenThisWeek: number;
  /** Monday of the next week (IST), when the weekly counts start again. */
  resetsOn: string;
}

/**
 * Quizzes a student created today and this week (Monday to Sunday, IST), and all they took part
 * in this week. The platform's public quizzes don't count.
 */
export async function quizUsage(
  db: Database,
  userId: string,
  now = new Date(),
): Promise<QuizUsage> {
  const today = istDate(now);
  const monday = weekStart(today);
  const since = (date: string) => new Date(`${date}T00:00:00+05:30`);
  const [rows] = await db.$queryRaw<
    Array<{ created_today: bigint; created_week: bigint; joined_week: bigint }>
  >`
    WITH created AS (
      SELECT created_at FROM challenges WHERE creator_id = ${userId}::uuid
         AND created_at >= ${since(monday)}
      UNION ALL
      SELECT created_at FROM live_sessions WHERE host_id = ${userId}::uuid
         AND NOT is_public_event AND created_at >= ${since(monday)}
    ),
    joined AS (
      SELECT lp.session_id::text AS id FROM live_participants lp
        JOIN live_sessions ls ON ls.id = lp.session_id
       WHERE lp.user_id = ${userId}::uuid AND ls.host_id <> ${userId}::uuid
         AND NOT ls.is_public_event AND lp.joined_at >= ${since(monday)}
      UNION
      SELECT a.quiz_id::text FROM attempts a
        JOIN challenges ch ON ch.quiz_id = a.quiz_id
       WHERE a.user_id = ${userId}::uuid AND ch.creator_id <> ${userId}::uuid
         AND a.started_at >= ${since(monday)}
    )
    SELECT (SELECT count(*) FROM created WHERE created_at >= ${since(today)}) AS created_today,
           (SELECT count(*) FROM created) AS created_week,
           (SELECT count(*) FROM joined) AS joined_week`;
  const createdThisWeek = Number(rows?.created_week ?? 0);
  return {
    createdToday: Number(rows?.created_today ?? 0),
    createdThisWeek,
    takenThisWeek: createdThisWeek + Number(rows?.joined_week ?? 0),
    resetsOn: daysBefore(monday, -7),
  };
}

export type QuizLimit = "DAY" | "WEEK_CREATE" | "WEEK_TOTAL";

/** Which limit (if any) stops the student creating or joining one more quiz. */
export function quizLimitHit(
  limits: TierLimits,
  usage: QuizUsage,
  action: "create" | "join",
): QuizLimit | null {
  if (limits.quizzesPerWeek !== null && usage.takenThisWeek >= limits.quizzesPerWeek)
    return "WEEK_TOTAL";
  if (action === "join") return null;
  if (limits.quizCreatesPerDay !== null && usage.createdToday >= limits.quizCreatesPerDay)
    return "DAY";
  if (limits.quizCreatesPerWeek !== null && usage.createdThisWeek >= limits.quizCreatesPerWeek)
    return "WEEK_CREATE";
  return null;
}

/** The 402 body for a quiz limit, with what the app needs to explain it. */
export function quizLimitDetail(limits: TierLimits, usage: QuizUsage, hit: QuizLimit) {
  return {
    limit: hit,
    usage,
    limits: {
      createsPerDay: limits.quizCreatesPerDay,
      createsPerWeek: limits.quizCreatesPerWeek,
      perWeek: limits.quizzesPerWeek,
    },
  };
}
