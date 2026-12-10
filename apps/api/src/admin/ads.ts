import type { Database, Prisma } from "@examprep/db";
import { z } from "zod";

import {
  ADS_CONFIG_KEY,
  adsConfig,
  adsWithDefaults,
  DEFAULT_ADS,
  forgetAds,
} from "../billing/ads.ts";
import type { Redis } from "../redis.ts";
import { audit } from "./audit.ts";
import type { AdminApp } from "./context.ts";
import { readBody } from "./http.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Ads: the rules (placements, pacing, ad units) and what was shown, by day and placement. */
export function registerAdsAdmin(app: AdminApp, { db, redis }: { db: Database; redis: Redis }) {
  app.get("/ads/config", async (c) => {
    const row = await db.appConfig.findUnique({ where: { key: ADS_CONFIG_KEY } });
    return c.json({ value: adsWithDefaults(row?.value), isDefault: !row, defaults: DEFAULT_ADS });
  });

  app.put("/ads/config", async (c) => {
    const body = await readBody(c, adsConfig);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: ADS_CONFIG_KEY } });
      const value = body.data as Prisma.InputJsonValue;
      await tx.appConfig.upsert({
        where: { key: ADS_CONFIG_KEY },
        create: {
          key: ADS_CONFIG_KEY,
          value,
          description: "Ads for Basic students: placements, pacing, AdMob units",
          updatedById: staff.id,
        },
        update: { value, version: { increment: 1 }, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "config.update",
        entity: "app_config",
        entityId: ADS_CONFIG_KEY,
        before: before?.value,
        after: body.data,
      });
    });
    await forgetAds(redis);
    return c.json(body.data);
  });

  /**
   * Shown, clicked and failed ads per day and placement, rewards granted (confirmed by AdMob)
   * and how many students see ads. Earnings are in the AdMob console.
   */
  app.get("/ads/report", async (c) => {
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const to = day.safeParse(c.req.query("to")).data ?? today;
    const fromDefault = new Date(`${to}T00:00:00Z`);
    fromDefault.setUTCDate(fromDefault.getUTCDate() - 29);
    const from = day.safeParse(c.req.query("from")).data ?? fromDefault.toISOString().slice(0, 10);
    const [stats, rewards, proUsers, students] = await Promise.all([
      db.$queryRaw<
        Array<{ date: Date; placement: string; event: string; count: number; users: number }>
      >`
        SELECT date, placement, event::text, count, users FROM ad_daily_stats
        WHERE date BETWEEN ${from}::date AND ${to}::date
        ORDER BY date, placement, event`,
      db.$queryRaw<Array<{ date: string; grants: bigint; students: bigint; questions: bigint }>>`
        SELECT to_char((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS date,
               count(*) AS grants, count(DISTINCT user_id) AS students, sum(reward_amount) AS questions
        FROM ad_reward_grants
        WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1 ORDER BY 1`,
      db.entitlement.findMany({
        where: { revokedAt: null, startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
        distinct: ["userId"],
        select: { userId: true },
      }),
      db.user.count({ where: { isAnonymous: false } }),
    ]);
    return c.json({
      from,
      to,
      stats: stats.map((s) => ({ ...s, date: s.date.toISOString().slice(0, 10) })),
      rewards: rewards.map((r) => ({
        date: r.date,
        grants: Number(r.grants),
        students: Number(r.students),
        questions: Number(r.questions),
      })),
      audience: { signedIn: students, pro: proUsers.length },
    });
  });
}
