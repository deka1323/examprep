import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { StudentApp, StudentDeps } from "./context.ts";
import {
  ACTIVITY_KINDS,
  bestFor,
  daysBefore,
  isBestOf,
  isPlausible,
  LOG_KINDS,
  LOG_MAX,
  MILESTONES,
  newMilestones,
  nextMilestones,
  readiness,
  standardRatio,
  weekStart,
  type ActivityKind,
  type FitnessRecord,
  type LogKind,
} from "./fitness-rules.ts";
import { istDate } from "./learning.ts";
import { touchStreak, type Tx } from "./submit.ts";

const iso = z.iso.datetime({ offset: true });
const clientId = z.string().min(8).max(64);
const KINDS = [...ACTIVITY_KINDS, ...LOG_KINDS] as const;

const activityBody = z
  .object({
    clientId,
    kind: z.enum(ACTIVITY_KINDS),
    source: z.enum(["GPS", "STOPWATCH", "MANUAL"]),
    startedAt: iso,
    movingSeconds: z.number().int().min(1).max(86_400),
    elapsedSeconds: z
      .number()
      .int()
      .min(1)
      .max(2 * 86_400),
    distanceM: z.number().int().min(0).max(500_000),
    /** Google encoded polyline of the cleaned track. */
    polyline: z.string().max(200_000).nullable().default(null),
    splits: z.array(z.number().int().min(1).max(86_400)).max(500).nullable().default(null),
    bestEfforts: z
      .record(z.string().regex(/^\d{3,6}$/), z.number().int().min(1).max(86_400))
      .nullable()
      .default(null),
    feel: z.enum(["EASY", "GOOD", "HARD", "TOO_HARD"]).nullable().default(null),
  })
  .strict()
  .refine((a) => a.elapsedSeconds >= a.movingSeconds, {
    message: "elapsed time can't be shorter than moving time",
    path: ["elapsedSeconds"],
  });

const logBody = z
  .object({
    clientId,
    kind: z.enum(LOG_KINDS),
    value: z.number().int().min(1).max(10_000),
    loggedAt: iso,
  })
  .strict()
  .refine((l) => l.value <= LOG_MAX[l.kind], {
    message: "that's more than one set or attempt can be",
    path: ["value"],
  });

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Phone clocks are often wrong: times outside a plausible window become the server's time. */
function plausible(value: string, now: Date): Date {
  const at = new Date(value);
  const delta = now.getTime() - at.getTime();
  return delta < -2 * 60 * 1000 || delta > MAX_AGE_MS ? now : at;
}

const day = (date: string) => new Date(`${date}T00:00:00Z`);

type Db = Database | Tx;

/** Everything milestones look at, read in a handful of grouped queries. */
export async function fitnessRecord(db: Db, userId: string, today: string): Promise<FitnessRecord> {
  const [longest, week, todayLogs, best, efforts, anyLog, anyActivity] = await Promise.all([
    db.fitnessActivity.groupBy({
      by: ["kind"],
      where: { userId, flagged: false },
      _max: { distanceM: true },
    }),
    db.fitnessActivity.groupBy({
      by: ["kind"],
      where: { userId, flagged: false, date: { gte: day(weekStart(today)) } },
      _sum: { distanceM: true },
    }),
    db.fitnessLog.groupBy({
      by: ["kind"],
      where: { userId, date: day(today) },
      _sum: { value: true },
    }),
    db.fitnessLog.groupBy({ by: ["kind"], where: { userId }, _max: { value: true } }),
    db.$queryRaw<Array<{ distance: string; seconds: number }>>`
      SELECT e.key AS distance, min(e.value::int) AS seconds
        FROM fitness_activities a, jsonb_each_text(a.best_efforts) e
       WHERE a.user_id = ${userId}::uuid AND a.kind = 'RUN' AND NOT a.flagged
       GROUP BY e.key`,
    db.fitnessLog.count({ where: { userId } }),
    db.fitnessActivity.count({ where: { userId } }),
  ]);
  return {
    any: anyLog + anyActivity > 0,
    longest: Object.fromEntries(longest.map((g) => [g.kind, g._max.distanceM ?? 0])),
    week: Object.fromEntries(week.map((g) => [g.kind, g._sum.distanceM ?? 0])),
    today: Object.fromEntries(todayLogs.map((g) => [g.kind, g._sum.value ?? 0])),
    best: Object.fromEntries(best.map((g) => [g.kind, g._max.value ?? 0])),
    efforts: Object.fromEntries(efforts.map((e) => [e.distance, Number(e.seconds)])),
  };
}

/** Inside a write: the streak, and any milestones this workout reached. */
async function afterWorkout(tx: Tx, userId: string, now: Date) {
  const streak = await touchStreak(tx, userId, now);
  const achieved = await tx.fitnessMilestone.findMany({
    where: { userId },
    select: { code: true },
  });
  const record = await fitnessRecord(tx, userId, istDate(now));
  const reached = newMilestones(record, new Set(achieved.map((m) => m.code)));
  if (reached.length) {
    await tx.fitnessMilestone.createMany({
      data: reached.map((code) => ({ userId, code, achievedAt: now })),
      skipDuplicates: true,
    });
  }
  return { streak, milestones: reached };
}

function lock(tx: Tx, userId: string) {
  // The same per-student lock answers take: streak and totals are updated one at a time.
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`;
}

const activitySummary = {
  id: true,
  kind: true,
  source: true,
  startedAt: true,
  date: true,
  movingSeconds: true,
  elapsedSeconds: true,
  distanceM: true,
  feel: true,
  flagged: true,
} as const;

function shapeActivity<T extends { date: Date }>(a: T) {
  return { ...a, date: istDate(a.date) };
}

/** Physical-test standards of the student's exams, with their best against each. */
export async function petReadiness(db: Database, userId: string, record: FitnessRecord) {
  const [targets, profile] = await Promise.all([
    db.userTargetExam.findMany({
      where: { userId },
      orderBy: [{ isPrimary: "desc" }, { addedAt: "asc" }],
      select: {
        examPaper: {
          select: {
            id: true,
            nameEn: true,
            nameAs: true,
            exam: { select: { nameEn: true, nameAs: true, shortNameEn: true, shortNameAs: true } },
            petStandards: { where: { isActive: true }, orderBy: { sortOrder: "asc" } },
          },
        },
      },
    }),
    db.fitnessProfile.findUnique({ where: { userId } }),
  ]);
  const withPet = targets.map((t) => t.examPaper).filter((p) => p.petStandards.length > 0);
  if (withPet.length === 0) return [];
  // Activities that can count for timed events: fastest whole efforts and best efforts.
  const activities = (
    await db.fitnessActivity.findMany({
      where: { userId, flagged: false },
      orderBy: { distanceM: "desc" },
      take: 200,
      select: { kind: true, distanceM: true, movingSeconds: true, bestEfforts: true },
    })
  ).map((a) => ({ ...a, bestEfforts: a.bestEfforts as Record<string, number> | null }));
  return withPet.map((paper) => {
    const standards = paper.petStandards
      .filter((s) => s.gender === null || !profile?.gender || s.gender === profile.gender)
      .map((s) => {
        const best = bestFor(s, activities, record.best);
        const ratio = standardRatio(s, best);
        return {
          id: s.id,
          kind: s.kind,
          gender: s.gender,
          distanceM: s.distanceM,
          maxSeconds: s.maxSeconds,
          minValue: s.minValue,
          notesEn: s.notesEn,
          notesAs: s.notesAs,
          sourceUrl: s.sourceUrl,
          best,
          ratio: Math.round(ratio * 100) / 100,
          met: ratio >= 1,
        };
      });
    // Until the student says which gender's standard applies, both rows show and there is no
    // single readiness figure.
    const genderNeeded = !profile?.gender && paper.petStandards.some((s) => s.gender !== null);
    return {
      paperId: paper.id,
      nameEn: paper.nameEn,
      nameAs: paper.nameAs,
      exam: paper.exam,
      standards,
      genderNeeded,
      readiness: genderNeeded ? null : readiness(standards.map((s) => s.ratio)),
    };
  });
}

export function registerFitness(app: StudentApp, { db }: StudentDeps) {
  /** The Fitness tab in one request: today, this week, goals, milestones, physical tests. */
  app.get("/fitness", async (c) => {
    const userId = c.get("student").id;
    const now = new Date();
    const today = istDate(now);
    const from = daysBefore(today, 6);
    const [record, stats, achieved, goals, recent, days, profile] = await Promise.all([
      fitnessRecord(db, userId, today),
      db.userStats.findUnique({ where: { userId }, select: { currentStreak: true } }),
      db.fitnessMilestone.findMany({ where: { userId }, orderBy: { achievedAt: "desc" } }),
      db.fitnessGoal.findMany({ where: { userId } }),
      db.fitnessActivity.findMany({
        where: { userId },
        orderBy: { startedAt: "desc" },
        take: 5,
        select: activitySummary,
      }),
      db.fitnessActivity.groupBy({
        by: ["date"],
        where: { userId, date: { gte: day(from) } },
        _sum: { distanceM: true },
      }),
      db.fitnessProfile.findUnique({ where: { userId } }),
    ]);
    const logDays = await db.fitnessLog.groupBy({
      by: ["date"],
      where: { userId, date: { gte: day(from) } },
      _count: { _all: true },
    });
    const distanceOn = new Map(days.map((d) => [istDate(d.date), d._sum.distanceM ?? 0]));
    const loggedOn = new Set(logDays.map((d) => istDate(d.date)));
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = daysBefore(today, 6 - i);
      const distanceM = distanceOn.get(date) ?? 0;
      return { date, distanceM, active: distanceOn.has(date) || loggedOn.has(date) };
    });
    const done = new Set(achieved.map((m) => m.code));
    return c.json({
      today,
      streak: stats?.currentStreak ?? 0,
      todayLogs: record.today,
      week: {
        days: week,
        distanceM: record.week,
        activeDays: week.filter((d) => d.active).length,
      },
      goals: goals.map((g) => ({
        kind: g.kind,
        period: g.period,
        target: g.target,
        progress:
          g.period === "WEEK"
            ? (record.week[g.kind as ActivityKind] ?? 0)
            : isBestOf(g.kind as LogKind)
              ? (record.best[g.kind as LogKind] ?? 0)
              : (record.today[g.kind as LogKind] ?? 0),
      })),
      bests: { logs: record.best, efforts: record.efforts, longest: record.longest },
      milestones: {
        achieved: achieved.map((m) => ({ code: m.code, achievedAt: m.achievedAt })),
        next: nextMilestones(record, done).map((m) => ({
          code: m.code,
          kind: m.kind,
          threshold: m.threshold,
          progress: Math.round(m.progress * 100) / 100,
        })),
        total: MILESTONES.length,
      },
      recent: recent.map(shapeActivity),
      pet: await petReadiness(db, userId, record),
      profile: profile
        ? { gender: profile.gender, heightCm: profile.heightCm, weightKg: profile.weightKg }
        : null,
    });
  });

  /** A finished run, walk or ride. Sending it twice changes nothing. */
  app.post("/fitness/activities", async (c) => {
    const body = await readBody(c, activityBody);
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const input = body.data;
    const now = new Date();
    const startedAt = plausible(input.startedAt, now);
    const result = await db.$transaction(
      async (tx) => {
        await lock(tx, userId);
        const existing = await tx.fitnessActivity.findUnique({
          where: { userId_clientId: { userId, clientId: input.clientId } },
          select: activitySummary,
        });
        if (existing) return { activity: existing, streak: null, milestones: [] as string[] };
        const flagged = !isPlausible(input);
        const activity = await tx.fitnessActivity.create({
          data: {
            userId,
            clientId: input.clientId,
            kind: input.kind,
            source: input.source,
            startedAt,
            date: day(istDate(startedAt)),
            movingSeconds: input.movingSeconds,
            elapsedSeconds: input.elapsedSeconds,
            distanceM: input.distanceM,
            polyline: input.source === "GPS" ? input.polyline : null,
            splits: input.splits ?? undefined,
            bestEfforts: input.kind === "RUN" && input.bestEfforts ? input.bestEfforts : undefined,
            feel: input.feel,
            flagged,
          },
          select: activitySummary,
        });
        return { activity, ...(await afterWorkout(tx, userId, now)) };
      },
      { timeout: 15_000 },
    );
    return c.json({ ...result, activity: shapeActivity(result.activity) });
  });

  app.get("/fitness/activities", async (c) => {
    const before = iso.safeParse(c.req.query("before"));
    const activities = await db.fitnessActivity.findMany({
      where: {
        userId: c.get("student").id,
        ...(before.success ? { startedAt: { lt: new Date(before.data) } } : {}),
      },
      orderBy: { startedAt: "desc" },
      take: 20,
      select: activitySummary,
    });
    return c.json(activities.map(shapeActivity));
  });

  app.get("/fitness/activities/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const activity = await db.fitnessActivity.findFirst({
      where: { id: id.data, userId: c.get("student").id },
      select: { ...activitySummary, polyline: true, splits: true, bestEfforts: true },
    });
    if (!activity) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(shapeActivity(activity));
  });

  app.patch("/fitness/activities/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z.object({ feel: z.enum(["EASY", "GOOD", "HARD", "TOO_HARD"]).nullable() }).strict(),
    );
    if (!body.ok) return body.response;
    const updated = await db.fitnessActivity.updateMany({
      where: { id: id.data, userId: c.get("student").id },
      data: { feel: body.data.feel },
    });
    if (!updated.count) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ ok: true });
  });

  app.delete("/fitness/activities/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const deleted = await db.fitnessActivity.deleteMany({
      where: { id: id.data, userId: c.get("student").id },
    });
    if (!deleted.count) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ ok: true });
  });

  /** One set or attempt. Sending it twice changes nothing. */
  app.post("/fitness/logs", async (c) => {
    const body = await readBody(c, logBody);
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const input = body.data;
    const now = new Date();
    const loggedAt = plausible(input.loggedAt, now);
    const result = await db.$transaction(
      async (tx) => {
        await lock(tx, userId);
        const existing = await tx.fitnessLog.findUnique({
          where: { userId_clientId: { userId, clientId: input.clientId } },
        });
        if (existing) return { log: existing, streak: null, milestones: [] as string[] };
        const log = await tx.fitnessLog.create({
          data: {
            userId,
            clientId: input.clientId,
            kind: input.kind,
            value: input.value,
            date: day(istDate(loggedAt)),
            loggedAt,
          },
        });
        return { log, ...(await afterWorkout(tx, userId, now)) };
      },
      { timeout: 15_000 },
    );
    return c.json({
      ...result,
      log: {
        id: result.log.id,
        kind: result.log.kind,
        value: result.log.value,
        date: istDate(result.log.date),
        loggedAt: result.log.loggedAt,
      },
    });
  });

  /** One exercise's screen: today's sets, the last 7 days, the best, and the goal. */
  app.get("/fitness/logs", async (c) => {
    const kind = z.enum(LOG_KINDS).safeParse(c.req.query("kind"));
    if (!kind.success)
      return c.json({ error: "VALIDATION", issues: [{ path: "kind", message: "required" }] }, 400);
    const userId = c.get("student").id;
    const today = istDate(new Date());
    const from = daysBefore(today, 6);
    const [entries, days, best, goal] = await Promise.all([
      db.fitnessLog.findMany({
        where: { userId, kind: kind.data, date: day(today) },
        orderBy: { loggedAt: "asc" },
        select: { id: true, value: true, loggedAt: true },
      }),
      db.fitnessLog.groupBy({
        by: ["date"],
        where: { userId, kind: kind.data, date: { gte: day(from) } },
        _sum: { value: true },
        _max: { value: true },
      }),
      db.fitnessLog.aggregate({ where: { userId, kind: kind.data }, _max: { value: true } }),
      db.fitnessGoal.findUnique({ where: { userId_kind: { userId, kind: kind.data } } }),
    ]);
    const bestOf = isBestOf(kind.data);
    const valueOn = new Map(
      days.map((d) => [istDate(d.date), (bestOf ? d._max.value : d._sum.value) ?? 0]),
    );
    const dailyTotals = await db.fitnessLog.groupBy({
      by: ["date"],
      where: { userId, kind: kind.data },
      _sum: { value: true },
    });
    return c.json({
      kind: kind.data,
      bestOf,
      today: entries,
      days: Array.from({ length: 7 }, (_, i) => {
        const date = daysBefore(today, 6 - i);
        return { date, value: valueOn.get(date) ?? 0 };
      }),
      best: best._max.value ?? null,
      bestDay: bestOf ? null : Math.max(0, ...dailyTotals.map((d) => d._sum.value ?? 0)),
      goal: goal ? { period: goal.period, target: goal.target } : null,
    });
  });

  app.delete("/fitness/logs/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const deleted = await db.fitnessLog.deleteMany({
      where: { id: id.data, userId: c.get("student").id },
    });
    if (!deleted.count) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ ok: true });
  });

  /** Sets a goal: a daily target for an exercise, or a weekly distance (metres). */
  app.put("/fitness/goals", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          kind: z.enum(KINDS),
          period: z.enum(["DAY", "WEEK"]),
          target: z.number().int().min(1).max(1_000_000),
        })
        .strict()
        .refine(
          (g) => (ACTIVITY_KINDS as readonly string[]).includes(g.kind) === (g.period === "WEEK"),
          { message: "distance goals are weekly; exercise goals are daily", path: ["period"] },
        ),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const { kind, period, target } = body.data;
    const goal = await db.fitnessGoal.upsert({
      where: { userId_kind: { userId, kind } },
      create: { userId, kind, period, target },
      update: { period, target },
      select: { kind: true, period: true, target: true },
    });
    return c.json(goal);
  });

  app.delete("/fitness/goals/:kind", async (c) => {
    const kind = z.enum(KINDS).safeParse(c.req.param("kind"));
    if (!kind.success) return c.json({ error: "NOT_FOUND" }, 404);
    await db.fitnessGoal.deleteMany({ where: { userId: c.get("student").id, kind: kind.data } });
    return c.json({ ok: true });
  });

  app.put("/fitness/profile", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().optional(),
          heightCm: z.number().int().min(100).max(250).nullable().optional(),
          weightKg: z.number().int().min(25).max(250).nullable().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    const profile = await db.fitnessProfile.upsert({
      where: { userId },
      create: { userId, ...body.data },
      update: body.data,
      select: { gender: true, heightCm: true, weightKg: true },
    });
    return c.json(profile);
  });
}
