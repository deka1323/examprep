import type { Database } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "../redis.ts";
import {
  periodOf,
  readBoard,
  type BoardRef,
  type Period,
  type Scope,
} from "../worker/leaderboards.ts";
import type { StudentApp } from "./context.ts";

const query = z.object({
  scope: z.enum(["GLOBAL", "DISTRICT", "BLOCK", "VILLAGE"]).default("GLOBAL"),
  period: z.enum(["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"]).default("WEEKLY"),
  paperId: z.uuid().optional(),
  subjectId: z.uuid().optional(),
});

/** The student's own district, block or village for local boards. */
async function areaFor(db: Database, userId: string, scope: Scope) {
  if (scope === "GLOBAL") return { ref: "all", place: null };
  const profile = await db.studentProfile.findUnique({
    where: { userId },
    select: {
      districtId: true,
      blockId: true,
      locationId: true,
      district: { select: { nameEn: true, nameAs: true } },
      block: { select: { nameEn: true, nameAs: true } },
      location: { select: { nameEn: true, nameAs: true, level: true } },
    },
  });
  if (scope === "DISTRICT" && profile?.districtId)
    return { ref: profile.districtId, place: profile.district };
  if (scope === "BLOCK" && profile?.blockId) return { ref: profile.blockId, place: profile.block };
  if (scope === "VILLAGE" && profile?.locationId && profile.location?.level === "VILLAGE") {
    return {
      ref: profile.locationId,
      place: { nameEn: profile.location.nameEn, nameAs: profile.location.nameAs },
    };
  }
  return null;
}

export function registerLeaderboards(
  app: StudentApp,
  { db, redis }: { db: Database; redis: Redis },
) {
  /** A live board: Assam, or the student's district, block or village; one exam or all. */
  app.get("/leaderboards", async (c) => {
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "VALIDATION" }, 400);
    const { scope, period, paperId, subjectId } = parsed.data;
    if (subjectId && !paperId)
      return c.json({ error: "VALIDATION", message: "a subject board needs a paper" }, 400);
    const student = c.get("student");
    const area = await areaFor(db, student.id, scope);
    if (!area)
      return c.json(
        { error: "NO_PLACE", message: "choose your place in settings to see local boards" },
        422,
      );
    const now = new Date();
    const { key, start, end } = periodOf(period as Period, now);
    const board: BoardRef = {
      period: period as Period,
      periodKey: key,
      scope,
      scopeRef: area.ref,
      paper: paperId ?? "all",
      subject: subjectId ?? "all",
    };
    const result = await readBoard(db, redis, board, student.id);
    return c.json({
      scope,
      place: area.place,
      period,
      periodStart: start,
      periodEnd: period === "ALL_TIME" ? null : end,
      // Guests can look, but appear on boards only once signed in.
      eligible: !student.isAnonymous,
      ...result,
    });
  });

  /** Last day's / week's / month's final standings (frozen at midnight). */
  app.get("/leaderboards/previous", async (c) => {
    const parsed = query.safeParse(c.req.query());
    if (!parsed.success || parsed.data.period === "ALL_TIME")
      return c.json({ error: "VALIDATION" }, 400);
    const { scope, period, paperId, subjectId } = parsed.data;
    const student = c.get("student");
    const area = await areaFor(db, student.id, scope);
    if (!area) return c.json({ error: "NO_PLACE" }, 422);
    const current = periodOf(period as Period, new Date());
    const previous = periodOf(period as Period, new Date(current.start.getTime() - 1));
    const snapshot = await db.leaderboardSnapshot.findFirst({
      where: {
        scope,
        scopeRefId: area.ref === "all" ? null : area.ref,
        examPaperId: paperId ?? null,
        subjectId: subjectId ?? null,
        period,
        periodStart: previous.start,
      },
      include: {
        entries: {
          orderBy: { rank: "asc" },
          take: 20,
          include: {
            user: {
              select: {
                profile: {
                  select: {
                    displayName: true,
                    leaderboardVisibility: true,
                    district: { select: { nameEn: true, nameAs: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!snapshot) return c.json({ period, periodStart: previous.start, rows: [], me: null });
    const mine = await db.leaderboardEntry.findFirst({
      where: { snapshotId: snapshot.id, userId: student.id },
      select: { rank: true, points: true },
    });
    return c.json({
      period,
      periodStart: snapshot.periodStart,
      periodEnd: snapshot.periodEnd,
      rows: snapshot.entries.map((e) => ({
        rank: e.rank,
        userId: e.userId,
        name:
          e.user.profile?.leaderboardVisibility === "PUBLIC" || e.userId === student.id
            ? (e.user.profile?.displayName ?? "Aspirant")
            : "Aspirant",
        district: e.user.profile?.district ?? null,
        points: e.points,
      })),
      me: mine,
    });
  });
}
