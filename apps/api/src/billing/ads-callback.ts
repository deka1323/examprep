import type { Database } from "@examprep/db";
import type { Hono } from "hono";
import { z } from "zod";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { type FetchKeys, grantReward, verifyRewardCallback } from "./ads.ts";

/**
 * GET /billing/admob/reward: AdMob's server-side verification callback for rewarded ads. Set it
 * as the rewarded ad unit's "server-side verification" URL in the AdMob console. AdMob calls it
 * once per completed ad, signed with Google's key; the app passes the student's id as user_id.
 * AdMob only needs a 200; anything else makes it retry, so only real failures answer 500.
 */
export function registerRewardCallback(
  app: Hono,
  deps: { db: Database; redis: Redis; logger: Logger; keys: FetchKeys },
) {
  app.get("/admob/reward", async (c) => {
    const raw = new URL(c.req.url).search.slice(1);
    // AdMob's console sends an unsigned request to check the URL when it's saved.
    if (!raw) return c.body(null, 200);
    let ok: boolean;
    try {
      ok = await verifyRewardCallback(raw, deps.keys);
    } catch (error) {
      deps.logger.error({ err: error }, "ads: verifier keys unavailable");
      return c.json({ error: "RETRY" }, 500);
    }
    if (!ok) {
      deps.logger.warn("ads: reward callback with a bad signature");
      return c.json({ error: "BAD_SIGNATURE" }, 403);
    }
    const params = new URLSearchParams(raw);
    const userId = z.uuid().safeParse(params.get("user_id")).data;
    const transactionId = params.get("transaction_id");
    if (!userId || !transactionId) return c.body(null, 200);
    const result = await grantReward(
      deps.db,
      deps.redis,
      {
        userId,
        transactionId,
        adUnitId: params.get("ad_unit") ?? "",
        rewardType: params.get("reward_item") ?? "questions",
      },
      deps.logger,
    );
    deps.logger.info({ result }, "ads: reward callback");
    return c.json({ result });
  });
}
