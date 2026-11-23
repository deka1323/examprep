import type { Database } from "@examprep/db";

import type { Redis } from "../redis.ts";
import { istDate } from "../student/learning.ts";

/**
 * Live leaderboards in Redis sorted sets: one per area (all of Assam, district, block, village)
 * × exam (all exams, one paper, or one paper + subject) × period (today, this week, this month,
 * all time), scored by leaderboard points. Postgres (attempts.points) is the source of truth:
 * boards can be rebuilt from it, and each finished period is frozen into a snapshot.
 */

export type Period = "DAILY" | "WEEKLY" | "MONTHLY" | "ALL_TIME";
export type Scope = "GLOBAL" | "DISTRICT" | "BLOCK" | "VILLAGE";
export const PERIODS: Period[] = ["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"];

const DAY_MS = 86_400_000;

/** The IST period an instant falls in: its key and its [start, end) in UTC. */
export function periodOf(period: Period, at: Date): { key: string; start: Date; end: Date } {
  const day = istDate(at); // YYYY-MM-DD in IST
  const istMidnight = (d: string) => new Date(Date.parse(`${d}T00:00:00+05:30`));
  if (period === "DAILY") {
    const start = istMidnight(day);
    return { key: day, start, end: new Date(start.getTime() + DAY_MS) };
  }
  if (period === "WEEKLY") {
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    const monday = new Date(Date.parse(`${day}T00:00:00Z`) - weekday * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const start = istMidnight(monday);
    return { key: `W${monday}`, start, end: new Date(start.getTime() + 7 * DAY_MS) };
  }
  if (period === "MONTHLY") {
    const month = day.slice(0, 7);
    const [y, m] = month.split("-").map(Number) as [number, number];
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    return { key: month, start: istMidnight(`${month}-01`), end: istMidnight(`${next}-01`) };
  }
  return { key: "all", start: new Date(0), end: new Date(Date.UTC(9999, 0, 1)) };
}

/** Old period boards expire on their own once they are no longer shown or snapshotted. */
const TTL_SECONDS: Record<Period, number | null> = {
  DAILY: 3 * 24 * 3600,
  WEEKLY: 21 * 24 * 3600,
  MONTHLY: 93 * 24 * 3600,
  ALL_TIME: null,
};

export interface BoardRef {
  period: Period;
  periodKey: string;
  scope: Scope;
  /** Location id, or "all" for GLOBAL. */
  scopeRef: string;
  /** Exam paper id or "all". */
  paper: string;
  /** Subject id (with a paper) or "all". */
  subject: string;
}

export const boardKey = (b: BoardRef) =>
  `lb:${b.period}:${b.periodKey}:${b.scope}:${b.scopeRef}:${b.paper}:${b.subject}`;

export function parseBoardKey(key: string): BoardRef | null {
  const [prefix, period, periodKey, scope, scopeRef, paper, subject] = key.split(":");
  if (prefix !== "lb" || !period || !periodKey || !scope || !scopeRef || !paper || !subject)
    return null;
  return { period: period as Period, periodKey, scope: scope as Scope, scopeRef, paper, subject };
}

interface Contribution {
  userId: string;
  examPaperId: string | null;
  submittedAt: Date;
  points: number;
  /** Points split by subject (in proportion to the correct answers' difficulty weights). */
  bySubject: Map<string, number>;
  areas: Array<{ scope: Scope; ref: string }>;
}

/** What one attempt adds to the boards, or null if it adds nothing (no points, hidden, guest). */
async function contributionOf(db: Database, attemptId: string): Promise<Contribution | null> {
  const attempt = await db.attempt.findUnique({
    where: { id: attemptId },
    select: {
      userId: true,
      examPaperId: true,
      points: true,
      submittedAt: true,
      status: true,
      test: { select: { examPaperId: true } },
      user: {
        select: {
          isAnonymous: true,
          banned: true,
          profile: {
            select: {
              leaderboardVisibility: true,
              districtId: true,
              blockId: true,
              locationId: true,
              location: { select: { level: true } },
            },
          },
        },
      },
    },
  });
  if (!attempt || attempt.points <= 0 || !attempt.submittedAt || attempt.status === "IN_PROGRESS")
    return null;
  const { user } = attempt;
  // Leaderboards are for signed-in students who haven't hidden themselves.
  if (user.isAnonymous || user.banned || user.profile?.leaderboardVisibility === "HIDDEN")
    return null;

  const rows = await db.$queryRaw<Array<{ subject_id: string; raw: number }>>`
    SELECT t.subject_id::text AS subject_id,
           sum(CASE q.difficulty WHEN 'EASY' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 5 END)::int AS raw
      FROM attempt_answers aa
      JOIN questions q ON q.id = aa.question_id
      JOIN question_topics qt ON qt.question_id = q.id AND qt.is_primary
      JOIN topics t ON t.id = qt.topic_id
     WHERE aa.attempt_id = ${attemptId}::uuid AND aa.is_correct
     GROUP BY t.subject_id`;
  const rawTotal = rows.reduce((n, r) => n + r.raw, 0);
  const bySubject = new Map(
    rows.map((r) => [r.subject_id, rawTotal ? Math.round((r.raw * attempt.points) / rawTotal) : 0]),
  );
  const profile = user.profile;
  const areas: Array<{ scope: Scope; ref: string }> = [{ scope: "GLOBAL", ref: "all" }];
  if (profile?.districtId) areas.push({ scope: "DISTRICT", ref: profile.districtId });
  if (profile?.blockId) areas.push({ scope: "BLOCK", ref: profile.blockId });
  if (profile?.locationId && profile.location?.level === "VILLAGE")
    areas.push({ scope: "VILLAGE", ref: profile.locationId });
  return {
    userId: attempt.userId,
    examPaperId: attempt.examPaperId ?? attempt.test?.examPaperId ?? null,
    submittedAt: attempt.submittedAt,
    points: attempt.points,
    bySubject,
    areas,
  };
}

function writes(c: Contribution, periods: Period[] = PERIODS) {
  const out: Array<{ key: string; points: number; ttl: number | null }> = [];
  for (const period of periods) {
    const { key: periodKey } = periodOf(period, c.submittedAt);
    for (const area of c.areas) {
      const base = { period, periodKey, scope: area.scope, scopeRef: area.ref };
      out.push({
        key: boardKey({ ...base, paper: "all", subject: "all" }),
        points: c.points,
        ttl: TTL_SECONDS[period],
      });
      if (c.examPaperId) {
        out.push({
          key: boardKey({ ...base, paper: c.examPaperId, subject: "all" }),
          points: c.points,
          ttl: TTL_SECONDS[period],
        });
        for (const [subjectId, points] of c.bySubject) {
          if (points > 0) {
            out.push({
              key: boardKey({ ...base, paper: c.examPaperId, subject: subjectId }),
              points,
              ttl: TTL_SECONDS[period],
            });
          }
        }
      }
    }
  }
  return out;
}

/** Adds one finished attempt to every board it belongs to, exactly once. */
export async function applyAttempt(
  db: Database,
  redis: Redis,
  attemptId: string,
): Promise<boolean> {
  const contribution = await contributionOf(db, attemptId);
  if (!contribution) return false;
  const first = await redis.set(`lb:applied:${attemptId}`, "1", "EX", 400 * 24 * 3600, "NX");
  if (first !== "OK") return false; // already counted (a repeated event)
  const pipeline = redis.multi();
  for (const w of writes(contribution)) {
    pipeline.zincrby(w.key, w.points, contribution.userId);
    if (w.ttl) pipeline.expire(w.key, w.ttl);
  }
  await pipeline.exec();
  return true;
}

export interface BoardRow {
  rank: number;
  userId: string;
  name: string;
  district: { nameEn: string; nameAs: string | null } | null;
  points: number;
}

/** The top of a board, the student's own place, and how many are on it. */
export async function readBoard(
  db: Database,
  redis: Redis,
  board: BoardRef,
  userId: string,
  limit = 50,
) {
  const key = boardKey(board);
  const [flat, myRank, myScore, total] = await Promise.all([
    redis.zrevrange(key, 0, limit - 1, "WITHSCORES"),
    redis.zrevrank(key, userId),
    redis.zscore(key, userId),
    redis.zcard(key),
  ]);
  const top: Array<{ userId: string; points: number }> = [];
  for (let i = 0; i < flat.length; i += 2)
    top.push({ userId: flat[i]!, points: Number(flat[i + 1]) });
  const profiles = await db.studentProfile.findMany({
    where: { userId: { in: top.map((t) => t.userId) } },
    select: {
      userId: true,
      displayName: true,
      leaderboardVisibility: true,
      district: { select: { nameEn: true, nameAs: true } },
    },
  });
  const byUser = new Map(profiles.map((p) => [p.userId, p]));
  const rows: BoardRow[] = top.map((t, i) => {
    const p = byUser.get(t.userId);
    // "Groups only": named only inside their groups; here they are just an aspirant.
    const named = p && p.leaderboardVisibility === "PUBLIC" ? p.displayName : "Aspirant";
    return {
      rank: i + 1,
      userId: t.userId,
      name: t.userId === userId ? (p?.displayName ?? named) : named,
      district: p?.district ?? null,
      points: t.points,
    };
  });
  return {
    rows,
    me: myRank === null ? null : { rank: myRank + 1, points: Number(myScore) },
    total,
  };
}

/**
 * Freezes the boards of a finished period (top 100 each) into Postgres, for history and
 * "last week's winners". Idempotent: a board already snapshotted is skipped.
 */
export async function snapshotPeriod(
  db: Database,
  redis: Redis,
  period: Exclude<Period, "ALL_TIME">,
  at: Date,
) {
  const { key: periodKey, start, end } = periodOf(period, at);
  let cursor = "0";
  let saved = 0;
  do {
    const [next, keys] = await redis.scan(
      cursor,
      "MATCH",
      `lb:${period}:${periodKey}:*`,
      "COUNT",
      500,
    );
    cursor = next;
    for (const key of keys) {
      const ref = parseBoardKey(key);
      if (!ref) continue;
      const filters = {
        scope: ref.scope,
        scopeRefId: ref.scopeRef === "all" ? null : ref.scopeRef,
        examPaperId: ref.paper === "all" ? null : ref.paper,
        subjectId: ref.subject === "all" ? null : ref.subject,
        period,
        periodStart: start,
      };
      if (await db.leaderboardSnapshot.findFirst({ where: filters, select: { id: true } }))
        continue;
      const flat = await redis.zrevrange(key, 0, 99, "WITHSCORES");
      const entries = [];
      for (let i = 0; i < flat.length; i += 2)
        entries.push({ rank: i / 2 + 1, userId: flat[i]!, points: Number(flat[i + 1]) });
      await db.leaderboardSnapshot.create({
        data: { ...filters, periodEnd: end, entries: { createMany: { data: entries } } },
      });
      saved += 1;
    }
  } while (cursor !== "0");
  return saved;
}

/**
 * Rebuilds the boards of one period from Postgres (after losing Redis, or to correct them).
 * Attempts are counted by when they were submitted (IST). Safe to run while the app is live:
 * boards are built under temporary keys and swapped in.
 */
export async function rebuildPeriod(db: Database, redis: Redis, period: Period, at: Date) {
  const { key: periodKey, start, end } = periodOf(period, at);
  const staged = new Map<string, Map<string, number>>();
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const ids = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id FROM attempts
       WHERE points > 0 AND status <> 'IN_PROGRESS' AND submitted_at >= ${start} AND submitted_at < ${end}
         AND id > ${after}::uuid
       ORDER BY id LIMIT 500`;
    if (ids.length === 0) break;
    for (const { id } of ids) {
      const c = await contributionOf(db, id);
      if (!c) continue;
      for (const w of writes(c, [period])) {
        const board = staged.get(w.key) ?? new Map<string, number>();
        board.set(c.userId, (board.get(c.userId) ?? 0) + w.points);
        staged.set(w.key, board);
      }
      await redis.set(`lb:applied:${id}`, "1", "EX", 400 * 24 * 3600);
    }
    after = ids[ids.length - 1]!.id;
  }
  // Remove boards of this period that no longer have anyone, then swap in the rebuilt ones.
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(
      cursor,
      "MATCH",
      `lb:${period}:${periodKey}:*`,
      "COUNT",
      500,
    );
    cursor = next;
    for (const key of keys) if (!staged.has(key)) await redis.del(key);
  } while (cursor !== "0");
  for (const [key, board] of staged) {
    const temp = `${key}:rebuild`;
    const pipeline = redis.multi().del(temp);
    for (const [userId, points] of board) pipeline.zadd(temp, points, userId);
    pipeline.rename(temp, key);
    if (TTL_SECONDS[period]) pipeline.expire(key, TTL_SECONDS[period]!);
    await pipeline.exec();
  }
  return staged.size;
}
