import type { Database, Prisma } from "@examprep/db";

import { CouponError, findCoupon, hasPaid, validateCoupon, type CouponProblem } from "./coupons.ts";
import type { ReferralPolicy } from "./policy.ts";

/**
 * What a student pays for each plan. Google Play takes the money, so every price must exist in
 * Play as an offer on the product: this module only chooses which offer a student may check out
 * with, from three sources:
 *   SALE    an automatic offer everyone sees while it runs,
 *   CREATOR the offer of the creator the student is credited to,
 *   CODE    the offer of an offer code the student typed.
 * By default the single lowest price wins. The rules may let discounts add up; the sum (capped)
 * must then match an offer of kind COMBINED at exactly that price, else the lowest single price
 * stands and the missing price is reported so staff can create it in Play.
 */

type Tx = Prisma.TransactionClient;
type Db = Database | Tx;

export type PartType = "SALE" | "CREATOR" | "CODE";

export interface PricePart {
  type: PartType;
  label: { en: string; as: string | null };
  discountPaise: number;
}

export interface Deal {
  planId: string;
  regularPaise: number;
  pricePaise: number;
  /** The Play offer to check out with; null = the regular price. */
  playOfferId: string | null;
  parts: PricePart[];
  /** The code the price uses (null when the code didn't apply to this plan). */
  couponCode: string | null;
  /** A combined price the rules allow but Play has no offer for (staff should add it). */
  missingCombinedPaise: number | null;
}

export interface PricedOffer {
  id: string;
  planId: string;
  playOfferId: string;
  kind: string;
  labelEn: string;
  labelAs: string | null;
  discountPct: number | null;
  pricePaise: number | null;
  isAutoApplied: boolean;
  isActive: boolean;
  validFrom: Date | null;
  validUntil: Date | null;
}

export interface PricedPlan {
  id: string;
  displayPricePaise: number;
  offers: PricedOffer[];
}

export const offerSelect = {
  id: true,
  planId: true,
  playOfferId: true,
  kind: true,
  labelEn: true,
  labelAs: true,
  discountPct: true,
  pricePaise: true,
  isAutoApplied: true,
  isActive: true,
  validFrom: true,
  validUntil: true,
} as const;

export const live = (o: PricedOffer, now: Date) =>
  o.isActive && (!o.validFrom || o.validFrom <= now) && (!o.validUntil || o.validUntil > now);

/** An offer's price: its own one-time price, else its percentage off, else the regular price. */
export function offerPrice(regular: number, o: Pick<PricedOffer, "pricePaise" | "discountPct">) {
  if (o.pricePaise !== null) return o.pricePaise;
  if (o.discountPct) return Math.round((regular * (100 - o.discountPct)) / 100);
  return regular;
}

interface Source {
  type: PartType;
  offer: PricedOffer;
  label: { en: string; as: string | null };
}

interface Candidate {
  pricePaise: number;
  offer: PricedOffer | null;
  parts: PricePart[];
}

/**
 * The best price for one plan, from the sources that apply to it. Pure: the inputs say which
 * sale, creator offer and code offer exist, the rules say how they may combine.
 */
export function bestDeal(
  plan: PricedPlan,
  sources: { sale?: Source | null; creator?: Source | null; code?: Source | null },
  rules: ReferralPolicy["discounts"],
  now: Date,
): Omit<Deal, "couponCode"> {
  const regular = plan.displayPricePaise;
  const part = (s: Source): PricePart => ({
    type: s.type,
    label: s.label,
    discountPaise: Math.max(0, regular - offerPrice(regular, s.offer)),
  });
  const candidates: Candidate[] = [{ pricePaise: regular, offer: null, parts: [] }];
  const singles = [sources.sale, sources.creator, sources.code].filter((s): s is Source =>
    Boolean(s),
  );
  for (const s of singles)
    candidates.push({ pricePaise: offerPrice(regular, s.offer), offer: s.offer, parts: [part(s)] });

  const combos: Source[][] = [];
  const { sale, creator, code } = sources;
  if (rules.stackCreatorWithOffer && creator) {
    if (sale) combos.push([creator, sale]);
    if (code) combos.push([creator, code]);
    if (sale && code && rules.stackCodeWithSale) combos.push([creator, code, sale]);
  }
  if (rules.stackCodeWithSale && code && sale) combos.push([code, sale]);

  let missing: number | null = null;
  const cap = Math.floor((regular * rules.maxDiscountPct) / 100);
  const combined = plan.offers.filter((o) => o.kind === "COMBINED" && live(o, now));
  for (const combo of combos) {
    const parts = combo.map(part);
    const total = Math.min(
      cap,
      parts.reduce((sum, p) => sum + p.discountPaise, 0),
    );
    const target = regular - total;
    const match = combined.find((o) => offerPrice(regular, o) === target);
    if (match) candidates.push({ pricePaise: target, offer: match, parts });
    else if (target < Math.min(...candidates.map((c) => c.pricePaise)))
      missing = missing === null ? target : Math.min(missing, target);
  }

  // Lowest price; on a tie, the one that shows more of what applied (the creator stays visible).
  const best = candidates.reduce((a, b) =>
    b.pricePaise < a.pricePaise ||
    (b.pricePaise === a.pricePaise && b.parts.length > a.parts.length)
      ? b
      : a,
  );
  return {
    planId: plan.id,
    regularPaise: regular,
    pricePaise: best.pricePaise,
    playOfferId: best.offer?.playOfferId ?? null,
    parts: best.parts,
    missingCombinedPaise: missing !== null && missing < best.pricePaise ? missing : null,
  };
}

export interface QuoteContext {
  creator: { name: string; offer: PricedOffer | null } | null;
  coupon: { code: string; offer: PricedOffer } | null;
  couponProblem: CouponProblem | null;
}

/** What applies to this student: their creator's offer and a typed offer code, if valid. */
export async function quoteContext(
  db: Db,
  userId: string,
  couponCode: string | null,
  policy: ReferralPolicy,
  now: Date,
  /** The purchase being checked (it doesn't count as an earlier purchase). */
  exceptPurchaseId?: string,
): Promise<QuoteContext> {
  const [attribution, paidBefore] = await Promise.all([
    db.userAttribution.findUnique({
      where: { userId },
      select: {
        creator: {
          select: { name: true, status: true, offer: { select: offerSelect } },
        },
      },
    }),
    hasPaid(db, userId, exceptPurchaseId),
  ]);
  const c = attribution?.creator;
  const creatorOffer =
    c && c.status === "ACTIVE" && c.offer && live(c.offer, now)
      ? policy.discounts.creatorDiscountFirstPurchaseOnly && paidBefore
        ? null
        : c.offer
      : null;

  let coupon: QuoteContext["coupon"] = null;
  let couponProblem: CouponProblem | null = null;
  if (couponCode) {
    const found = await findCoupon(db, couponCode);
    try {
      await validateCoupon(db, found, userId, policy, now);
      if (found!.kind === "PLAY_OFFER" && found!.offer) {
        const offer = await db.playOffer.findUnique({
          where: { id: found!.offer.id },
          select: offerSelect,
        });
        if (offer) coupon = { code: found!.code, offer };
      }
    } catch (error) {
      if (!(error instanceof CouponError)) throw error;
      couponProblem = error.code;
    }
  }
  return {
    creator: c && c.status === "ACTIVE" ? { name: c.name, offer: creatorOffer } : null,
    coupon,
    couponProblem,
  };
}

/** The deal for each plan, for this student. */
export function dealsFor(
  plans: PricedPlan[],
  ctx: QuoteContext,
  policy: ReferralPolicy,
  now: Date,
): Deal[] {
  return plans.map((plan) => {
    const regular = plan.displayPricePaise;
    const sale = plan.offers
      .filter((o) => o.isAutoApplied && o.kind !== "COMBINED" && live(o, now))
      .sort((a, b) => offerPrice(regular, a) - offerPrice(regular, b))[0];
    const creatorOffer = ctx.creator?.offer?.planId === plan.id ? ctx.creator.offer : null;
    const codeOffer = ctx.coupon?.offer.planId === plan.id ? ctx.coupon.offer : null;
    const deal = bestDeal(
      plan,
      {
        sale: sale
          ? { type: "SALE", offer: sale, label: { en: sale.labelEn, as: sale.labelAs } }
          : null,
        creator: creatorOffer
          ? {
              type: "CREATOR",
              offer: creatorOffer,
              label: { en: `${ctx.creator!.name}'s code`, as: `${ctx.creator!.name}ৰ ক'ড` },
            }
          : null,
        code: codeOffer
          ? {
              type: "CODE",
              offer: codeOffer,
              label: { en: codeOffer.labelEn, as: codeOffer.labelAs },
            }
          : null,
      },
      policy.discounts,
      now,
    );
    return {
      ...deal,
      couponCode: deal.parts.some((p) => p.type === "CODE") ? ctx.coupon!.code : null,
    };
  });
}

/**
 * After Play reports a purchase: was its offer one this student could have chosen? Returns the
 * code to count when the price used one. An unexpected offer still stands (Play charged it) but
 * is flagged on the purchase's timeline for staff.
 */
export async function checkPurchasedOffer(
  db: Db,
  input: {
    userId: string;
    planId: string;
    purchaseId: string;
    playOfferId: string | null;
    couponCode: string | null;
  },
  policy: ReferralPolicy,
  now: Date,
): Promise<{ expected: boolean; couponCode: string | null }> {
  if (!input.playOfferId) return { expected: true, couponCode: null };
  const plan = await db.plan.findUnique({
    where: { id: input.planId },
    select: { id: true, displayPricePaise: true, offers: { select: offerSelect } },
  });
  if (!plan) return { expected: false, couponCode: null };
  const offer = plan.offers.find((o) => o.playOfferId === input.playOfferId);
  if (!offer) return { expected: false, couponCode: null };
  const ctx = await quoteContext(db, input.userId, input.couponCode, policy, now, input.purchaseId);
  // The deal the paywall showed, or any single offer the student was entitled to see.
  const [deal] = dealsFor([plan], ctx, policy, now);
  if (deal!.playOfferId === input.playOfferId)
    return { expected: true, couponCode: deal!.couponCode };
  if (offer.isAutoApplied && live(offer, now)) return { expected: true, couponCode: null };
  if (ctx.creator?.offer?.id === offer.id) return { expected: true, couponCode: null };
  if (ctx.coupon?.offer.id === offer.id) return { expected: true, couponCode: ctx.coupon.code };
  return { expected: false, couponCode: null };
}
