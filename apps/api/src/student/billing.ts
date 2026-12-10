import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf, readTiers } from "../billing/access.ts";
import { BillingUnavailable, type PlayApi } from "../billing/play.ts";
import { CouponError, recordAttribution, redeemCoupon } from "../billing/coupons.ts";
import { examPassEnd, PurchaseError, syncPurchase } from "../billing/sync.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp } from "./context.ts";

const ERROR_STATUS: Record<PurchaseError["code"], 400 | 403 | 404 | 409 | 422> = {
  UNKNOWN_TOKEN: 404,
  UNKNOWN_PLAN: 422,
  WRONG_ACCOUNT: 403,
  TOKEN_IN_USE: 409,
  ACCOUNT_DELETED: 409,
  PAPER_REQUIRED: 422,
  UNKNOWN_PAPER: 422,
};

/** Offers shown to everyone without a code (seasonal sales), while they are valid. */
function liveOffers(now: Date) {
  return {
    where: {
      isActive: true,
      isAutoApplied: true,
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
        { OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
      ],
    },
    select: {
      playOfferId: true,
      kind: true,
      labelEn: true,
      labelAs: true,
      discountPct: true,
      freeDays: true,
      validUntil: true,
    },
  };
}

/** The student's plan: the tier and its limits (for a paper, or overall), and what grants it. */
export async function planSummary(
  db: Database,
  redis: Redis,
  userId: string,
  paperId: string | null,
  now = new Date(),
) {
  const { tier, limits, grants } = await accessOf(db, redis, userId, paperId, now);
  return { tier, limits, grants };
}

export function registerBilling(
  app: StudentApp,
  deps: { db: Database; redis: Redis; play: PlayApi; logger: Logger },
) {
  const { db, redis } = deps;

  /** The paywall: active plans with their seasonal offers, the tiers compared, the student's plan. */
  app.get("/plans", async (c) => {
    const now = new Date();
    const student = c.get("student");
    const paperId = z.uuid().safeParse(c.req.query("paperId")).data ?? null;
    const [plans, tiers, mine, passEndsOn] = await Promise.all([
      db.plan.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: "asc" }, { displayPricePaise: "asc" }],
        select: {
          id: true,
          code: true,
          nameEn: true,
          nameAs: true,
          tier: true,
          scope: true,
          billing: true,
          playProductId: true,
          playBasePlanId: true,
          examPaperId: true,
          displayPricePaise: true,
          features: true,
          offers: liveOffers(now),
        },
      }),
      readTiers(db, redis),
      planSummary(db, redis, student.id, paperId, now),
      // What an all-exams pass bought now would last until (from the student's target exams).
      examPassEnd(db, null, now, student.id),
    ]);
    return c.json({
      plans: plans.filter((p) => !p.examPaperId || !paperId || p.examPaperId === paperId),
      passEndsOn: passEndsOn.toISOString(),
      tiers,
      current: mine,
      // Purchases need a verified phone so the plan can follow the student to a new phone.
      canBuy: !student.isAnonymous,
      // Set as obfuscatedAccountId at checkout; the server checks it on every purchase.
      accountId: student.id,
    });
  });

  app.get("/me/plan", async (c) => {
    const paperId = z.uuid().safeParse(c.req.query("paperId")).data ?? null;
    return c.json(await planSummary(db, redis, c.get("student").id, paperId));
  });

  /**
   * The app reports a purchase (right after checkout, or when restoring). The server verifies it
   * with Play, grants access and acknowledges it. Safe to repeat.
   */
  app.post("/purchases", async (c) => {
    const student = c.get("student");
    if (student.isAnonymous) return c.json({ error: "SIGN_IN_REQUIRED" }, 403);
    const body = await readBody(
      c,
      z
        .object({
          kind: z.enum(["subs", "inapp"]),
          productId: z.string().min(1).max(200),
          purchaseToken: z.string().min(10).max(4000),
          examPaperId: z.uuid().nullable().optional(),
          couponCode: z.string().max(40).nullable().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    try {
      const result = await syncPurchase(deps, {
        kind: body.data.kind,
        productId: body.data.productId,
        token: body.data.purchaseToken,
        userId: student.id,
        examPaperId: body.data.examPaperId ?? null,
        couponCode: body.data.couponCode ?? null,
      });
      return c.json({
        state: result.state,
        tier: result.tier,
        examPaperId: result.examPaperId,
        expiresAt: result.expiresAt,
        plan: await planSummary(db, redis, student.id, result.examPaperId),
      });
    } catch (error) {
      if (error instanceof PurchaseError)
        return c.json({ error: error.code, message: error.message }, ERROR_STATUS[error.code]);
      if (error instanceof BillingUnavailable) return c.json({ error: "BILLING_UNAVAILABLE" }, 503);
      throw error;
    }
  });

  /**
   * A coupon or creator code. Free-days codes grant access at once; Play-offer codes return the
   * offer to check out with. Wrong guesses are limited, so codes can't be found by trying.
   */
  app.post("/coupons/redeem", async (c) => {
    const student = c.get("student");
    if (student.isAnonymous) return c.json({ error: "SIGN_IN_REQUIRED" }, 403);
    const body = await readBody(c, z.object({ code: z.string().min(1).max(40) }).strict());
    if (!body.ok) return body.response;
    const key = `coupon-tries:${student.id}`;
    const tries = await redis.incr(key);
    if (tries === 1) await redis.expire(key, 3600);
    if (tries > 10) return c.json({ error: "TOO_MANY_TRIES" }, 429);
    try {
      const result = await redeemCoupon(db, redis, student.id, body.data.code);
      if (result.kind === "FREE_DAYS")
        return c.json({ ...result, plan: await planSummary(db, redis, student.id, null) });
      return c.json(result);
    } catch (error) {
      if (error instanceof CouponError)
        return c.json({ error: error.code }, error.code === "NOT_FOUND" ? 404 : 409);
      throw error;
    }
  });

  /** Where the student came from (Play install referrer, or a creator's link). Once per install. */
  app.post("/attribution", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          installReferrer: z.string().max(1000).nullable().optional(),
          code: z.string().max(40).nullable().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    await recordAttribution(db, c.get("student").id, body.data);
    return c.json({ ok: true });
  });
}
