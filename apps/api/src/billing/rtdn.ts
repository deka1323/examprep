import type { Database } from "@examprep/db";
import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { BillingUnavailable, type PlayApi } from "./play.ts";
import { type FetchKeys, googleRewardKeys } from "./ads.ts";
import { registerRewardCallback } from "./ads-callback.ts";
import { PurchaseError, syncPurchase, voidPurchase } from "./sync.ts";

/**
 * Google Play real-time developer notifications, pushed by Cloud Pub/Sub to
 * POST /billing/play/rtdn. Pub/Sub signs each push with a Google OIDC token for a service account
 * we choose; anything else is refused. A notification only says "something changed": the server
 * always asks Play for the current state (syncPurchase).
 *
 * Answering non-2xx makes Pub/Sub retry with back-off, so only real failures do that.
 */
export interface RtdnConfig {
  packageName: string;
  /** The push subscription's audience (we use the endpoint URL). */
  audience: string;
  /** The service account Pub/Sub signs pushes as. */
  serviceAccount: string;
}

const GOOGLE_CERTS = new URL("https://www.googleapis.com/oauth2/v3/certs");

export function createRtdnRouter(deps: {
  db: Database;
  redis: Redis;
  play: PlayApi;
  logger: Logger;
  config: RtdnConfig | null;
  /** Tests pass their own keys. */
  keys?: JWTVerifyGetKey;
  rewardKeys?: FetchKeys;
}) {
  const app = new Hono();
  const keys = deps.keys ?? createRemoteJWKSet(GOOGLE_CERTS);

  app.post("/play/rtdn", async (c) => {
    const config = deps.config;
    if (!config) return c.json({ error: "BILLING_UNAVAILABLE" }, 503);

    const bearer = c.req.header("authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!bearer) return c.json({ error: "UNAUTHENTICATED" }, 401);
    try {
      const { payload } = await jwtVerify(bearer, keys, {
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: config.audience,
      });
      if (payload.email !== config.serviceAccount || payload.email_verified !== true)
        throw new Error("unexpected signer");
    } catch (error) {
      deps.logger.warn({ err: error }, "rtdn: rejected push");
      return c.json({ error: "UNAUTHENTICATED" }, 401);
    }

    let note: Record<string, unknown>;
    try {
      const body = (await c.req.json()) as { message?: { data?: string } };
      note = JSON.parse(Buffer.from(body.message?.data ?? "", "base64").toString("utf8"));
    } catch {
      // Malformed messages will never parse: acknowledge so Pub/Sub stops sending them.
      deps.logger.warn("rtdn: unreadable message");
      return c.body(null, 204);
    }
    if (note.packageName !== config.packageName) return c.body(null, 204);

    const sub = note.subscriptionNotification as
      { purchaseToken: string; subscriptionId: string; notificationType: number } | undefined;
    const product = note.oneTimeProductNotification as
      { purchaseToken: string; sku: string; notificationType: number } | undefined;
    const voided = note.voidedPurchaseNotification as { purchaseToken: string } | undefined;

    try {
      if (voided) {
        await voidPurchase(deps.db, deps.redis, voided.purchaseToken, new Date(), "RTDN", voided);
      } else if (sub || product) {
        await syncPurchase(deps, {
          kind: sub ? "subs" : "inapp",
          productId: sub ? sub.subscriptionId : product!.sku,
          token: sub ? sub.purchaseToken : product!.purchaseToken,
          userId: null,
          source: "RTDN",
        });
      }
      // testNotification and anything new: nothing to do.
      return c.body(null, 204);
    } catch (error) {
      // A purchase we can never match (another app's product, no account id): don't retry.
      if (error instanceof PurchaseError) {
        deps.logger.warn({ code: error.code }, "rtdn: purchase not applied");
        return c.body(null, 204);
      }
      if (error instanceof BillingUnavailable) return c.json({ error: "BILLING_UNAVAILABLE" }, 503);
      deps.logger.error({ err: error }, "rtdn: failed, Pub/Sub will retry");
      return c.json({ error: "RETRY" }, 500);
    }
  });

  registerRewardCallback(app, {
    db: deps.db,
    redis: deps.redis,
    logger: deps.logger,
    keys: deps.rewardKeys ?? googleRewardKeys(),
  });

  return app;
}
