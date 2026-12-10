import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf, practiceAllowance } from "../billing/access.ts";
import { AD_EVENTS, PLACEMENTS, readAds, recordAdEvents } from "../billing/ads.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp } from "./context.ts";
import { istDate } from "./learning.ts";

/** Google's sample ad units: shown in test mode so nobody clicks real ads while testing. */
const TEST_UNITS = {
  banner: "ca-app-pub-3940256099942544/6300978111",
  interstitial: "ca-app-pub-3940256099942544/1033173712",
  rewarded: "ca-app-pub-3940256099942544/5224354917",
};

export function registerAds(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  /**
   * What the app may show this student: nothing for Pro (or with ads switched off); for Basic
   * the placements, the pacing rules and the ad units, plus today's rewarded ads left.
   */
  app.get("/ads", async (c) => {
    const userId = c.get("student").id;
    const now = new Date();
    const [config, access] = await Promise.all([
      readAds(db, redis),
      accessOf(db, redis, userId, null, now),
    ]);
    if (!config.enabled || !access.limits.ads) return c.json({ enabled: false });
    const units = config.testMode ? TEST_UNITS : config.units;
    const dayStart = new Date(new Date(`${istDate(now)}T00:00:00Z`).getTime() - 5.5 * 3_600_000);
    const [rewardedToday, allowance] = await Promise.all([
      db.adRewardGrant.count({ where: { userId, createdAt: { gte: dayStart } } }),
      practiceAllowance(db, redis, userId, null, now),
    ]);
    return c.json({
      enabled: true,
      units,
      placements: {
        ...config.placements,
        // A placement without its ad unit can't show anything.
        HOME_BANNER: config.placements.HOME_BANNER && Boolean(units.banner),
        LIST_BANNER: config.placements.LIST_BANNER && Boolean(units.banner),
        AFTER_SET: config.placements.AFTER_SET && Boolean(units.interstitial),
        SESSION_BREAK: config.placements.SESSION_BREAK && Boolean(units.interstitial),
        REWARDED: config.placements.REWARDED && Boolean(units.rewarded),
      },
      afterSetMinGapMinutes: config.afterSetMinGapMinutes,
      afterSetPerDay: config.afterSetPerDay,
      sessionBreakMinutes: config.sessionBreakMinutes,
      rewardedQuestions: config.rewardedQuestions,
      rewardedLeft: Math.max(0, config.rewardedPerDay - rewardedToday),
      daily: { limit: allowance.limit, used: allowance.used, remaining: allowance.remaining },
    });
  });

  /** The app's ad events, batched: counts per day and placement for the admin report. */
  app.post("/ads/events", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          events: z
            .array(
              z
                .object({
                  placement: z.enum(PLACEMENTS),
                  event: z.enum(AD_EVENTS),
                  n: z.number().int().min(1).max(50),
                })
                .strict(),
            )
            .min(1)
            .max(25),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    // A plain count: REWARDED here is only what the app saw; questions come from AdMob's callback.
    await recordAdEvents(db, redis, c.get("student").id, body.data.events);
    return c.body(null, 204);
  });
}
