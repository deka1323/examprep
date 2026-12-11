import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf, readTiers } from "../billing/access.ts";
import { BillingUnavailable, type PlayApi } from "../billing/play.ts";
import {
  applyCreatorCode,
  attributionView,
  creatorByCode,
  recordHeardFrom,
  recordInstall,
} from "../billing/attribution.ts";
import { CouponError, normalizeCode, redeemCoupon } from "../billing/coupons.ts";
import { clientIp } from "../billing/links.ts";
import { readPolicy } from "../billing/policy.ts";
import { dealsFor, offerSelect, quoteContext } from "../billing/pricing.ts";
import type { DataKey } from "../billing/secrets.ts";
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
  deps: { db: Database; redis: Redis; play: PlayApi; logger: Logger; key: DataKey },
) {
  const { db, redis } = deps;

  /**
   * The paywall: active plans with this student's price for each (a sale, their creator's
   * discount, an offer code from `?code=`, as the rules allow), the tiers compared, the
   * student's plan.
   */
  app.get("/plans", async (c) => {
    const now = new Date();
    const student = c.get("student");
    const paperId = z.uuid().safeParse(c.req.query("paperId")).data ?? null;
    const rawCode = c.req.query("code");
    const code = rawCode ? normalizeCode(rawCode).slice(0, 40) || null : null;
    const policy = await readPolicy(db, redis);
    const [plans, tiers, mine, passEndsOn, ctx] = await Promise.all([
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
          offers: { select: offerSelect },
        },
      }),
      readTiers(db, redis),
      planSummary(db, redis, student.id, paperId, now),
      // What an all-exams pass bought now would last until (from the student's target exams).
      examPassEnd(db, null, now, student.id),
      quoteContext(db, student.id, student.isAnonymous ? null : code, policy, now),
    ]);
    const shown = plans.filter((p) => !p.examPaperId || !paperId || p.examPaperId === paperId);
    const deals = new Map(dealsFor(shown, ctx, policy, now).map((d) => [d.planId, d]));
    return c.json({
      plans: shown.map(({ offers: _offers, ...plan }) => {
        const deal = deals.get(plan.id)!;
        return {
          ...plan,
          deal: {
            pricePaise: deal.pricePaise,
            regularPaise: deal.regularPaise,
            playOfferId: deal.playOfferId,
            parts: deal.parts,
            couponCode: deal.couponCode,
          },
        };
      }),
      creator: ctx.creator ? { name: ctx.creator.name } : null,
      couponProblem: code ? ctx.couponProblem : null,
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
   * A creator's code or an offer code, in the same box. A creator code credits the student to
   * the creator (their price then shows on the paywall); free-days codes grant access at once;
   * Play-offer codes return the offer, and the paywall prices plans with `?code=`. Wrong guesses
   * are limited, so codes can't be found by trying.
   */
  app.post("/coupons/redeem", async (c) => {
    const student = c.get("student");
    const body = await readBody(c, z.object({ code: z.string().min(1).max(40) }).strict());
    if (!body.ok) return body.response;
    const key = `coupon-tries:${student.id}`;
    const tries = await redis.incr(key);
    if (tries === 1) await redis.expire(key, 3600);
    if (tries > 10) return c.json({ error: "TOO_MANY_TRIES" }, 429);
    const policy = await readPolicy(db, redis);
    const creator = await creatorByCode(db, body.data.code);
    if (creator) {
      if (creator.status !== "ACTIVE") return c.json({ error: "NOT_FOUND" }, 404);
      const result = await applyCreatorCode(db, student.id, creator.id, creator.code, policy);
      if (result === "CREDITED" || result === "SAME")
        return c.json({ kind: "CREATOR", code: creator.code, creator: { name: creator.name } });
      if (result === "SELF") return c.json({ error: "OWN_CODE" }, 409);
      if (result === "INACTIVE") return c.json({ error: "NOT_FOUND" }, 404);
      return c.json({ error: "CREATOR_LOCKED" }, 409);
    }
    if (student.isAnonymous) return c.json({ error: "SIGN_IN_REQUIRED" }, 403);
    try {
      const result = await redeemCoupon(db, redis, student.id, body.data.code, policy);
      if (result.kind === "FREE_DAYS")
        return c.json({ ...result, plan: await planSummary(db, redis, student.id, null) });
      return c.json(result);
    } catch (error) {
      if (error instanceof CouponError)
        return c.json({ error: error.code }, error.code === "NOT_FOUND" ? 404 : 409);
      throw error;
    }
  });

  /**
   * The app's first report after install: Play's install referrer (UTM tags, and a creator's code
   * when the install came through their link) and the phone model. Once per install.
   */
  app.post("/attribution", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          installReferrer: z.string().max(1000).nullable().optional(),
          code: z.string().max(40).nullable().optional(),
          deviceModel: z.string().max(80).nullable().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const student = c.get("student");
    await recordInstall(
      db,
      deps.key,
      student.id,
      { ...body.data, ip: clientIp(c) },
      await readPolicy(db, redis),
    );
    return c.json(await attributionView(db, student.id));
  });

  /** Who the student is credited to, and whether onboarding should ask where they heard of us. */
  app.get("/attribution", async (c) => c.json(await attributionView(db, c.get("student").id)));

  /** "Where did you hear about us?" (asked once, in onboarding). */
  app.put("/attribution/heard-from", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          heardFrom: z.enum([
            "YOUTUBE",
            "INSTAGRAM",
            "FACEBOOK",
            "TELEGRAM",
            "WHATSAPP",
            "FRIEND",
            "PLAY_STORE",
            "COACHING",
            "OTHER",
          ]),
          creatorId: z.uuid().nullable().optional(),
          text: z.string().trim().max(120).nullable().optional(),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const student = c.get("student");
    await recordHeardFrom(db, student.id, body.data, await readPolicy(db, redis));
    return c.json(await attributionView(db, student.id));
  });

  /** The creators a student can pick in "Where did you hear about us?". */
  app.get("/creators", async (c) => {
    const cached = await redis.get("creators:listed").catch(() => null);
    if (cached) return c.json(JSON.parse(cached));
    const creators = await db.creator.findMany({
      where: { status: "ACTIVE", isListed: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, channelUrl: true },
    });
    await redis.set("creators:listed", JSON.stringify(creators), "EX", 300).catch(() => undefined);
    return c.json(creators);
  });
}
