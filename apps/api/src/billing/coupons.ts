import type { Database, Prisma } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "../redis.ts";
import { forgetAccess } from "./access.ts";
import type { ReferralPolicy } from "./policy.ts";

/**
 * Offer codes ("coupons"). A coupon either unlocks a Play offer at checkout (the discount is
 * Play's, the server only decides who may see it) or grants free days of a tier directly.
 * Creator codes are not coupons: they live on the creator (see attribution.ts), and the same
 * code box accepts both.
 */

const DAY_MS = 86_400_000;

/** Who may use a coupon. Every rule set must hold; an empty object means everyone. */
export const eligibility = z
  .object({
    /** Only accounts created at most this many days ago. */
    newUsersWithinDays: z.number().int().min(1).max(365).optional(),
    /** Only students who have never paid for a plan. */
    noPriorPurchase: z.boolean().optional(),
    /** Only students whose plan lapsed (paid before, nothing active now): win-back. */
    lapsedOnly: z.boolean().optional(),
    /** Only students in these districts (their profile place). */
    districtIds: z.array(z.uuid()).min(1).max(50).optional(),
    /** Only students preparing for these papers (any of their target exams). */
    examPaperIds: z.array(z.uuid()).min(1).max(50).optional(),
    /** Only these students (an offer given to particular accounts). */
    userIds: z.array(z.uuid()).min(1).max(500).optional(),
  })
  .strict();
export type Eligibility = z.infer<typeof eligibility>;

export const COUPON_CODE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");

export type CouponProblem =
  | "NOT_FOUND"
  | "NOT_STARTED"
  | "EXPIRED"
  | "USED_UP"
  | "ALREADY_USED"
  | "NOT_ELIGIBLE"
  | "CODE_LIMIT";

export class CouponError extends Error {
  constructor(readonly code: CouponProblem) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;
export type FoundCoupon = NonNullable<Awaited<ReturnType<typeof findCoupon>>>;

export function findCoupon(db: Database | Tx, code: string) {
  return db.coupon.findUnique({
    where: { code: normalizeCode(code) },
    include: {
      offer: {
        select: {
          id: true,
          planId: true,
          playOfferId: true,
          labelEn: true,
          labelAs: true,
          discountPct: true,
          freeDays: true,
          pricePaise: true,
          isActive: true,
          validFrom: true,
          validUntil: true,
          plan: { select: { id: true, code: true, playProductId: true, isActive: true } },
        },
      },
    },
  });
}

/** Checks one rule set against the student. Pure inputs, so the rules are easy to test. */
export function meetsEligibility(
  rules: Eligibility,
  student: {
    id?: string;
    createdAt: Date;
    districtId: string | null;
    paperIds: string[];
    paidBefore: boolean;
    activeNow: boolean;
  },
  now: Date,
): boolean {
  if (
    rules.newUsersWithinDays &&
    now.getTime() - student.createdAt.getTime() > rules.newUsersWithinDays * DAY_MS
  )
    return false;
  if (rules.noPriorPurchase && student.paidBefore) return false;
  if (rules.lapsedOnly && (!student.paidBefore || student.activeNow)) return false;
  if (rules.districtIds && (!student.districtId || !rules.districtIds.includes(student.districtId)))
    return false;
  if (rules.examPaperIds && !student.paperIds.some((id) => rules.examPaperIds!.includes(id)))
    return false;
  if (rules.userIds && (!student.id || !rules.userIds.includes(student.id))) return false;
  return true;
}

/** Whether a student has paid for any plan (a refund or a revoked purchase doesn't count). */
export async function hasPaid(db: Database | Tx, userId: string, exceptPurchaseId?: string) {
  const paid = await db.purchase.count({
    where: {
      userId,
      state: { notIn: ["PENDING", "REVOKED", "REFUNDED"] },
      ...(exceptPurchaseId ? { NOT: { id: exceptPurchaseId } } : {}),
    },
  });
  return paid > 0;
}

/** Everything that must hold before a coupon is used (checked again inside the transaction). */
export async function validateCoupon(
  db: Database | Tx,
  coupon: FoundCoupon | null,
  userId: string,
  policy: ReferralPolicy,
  now: Date,
) {
  if (!coupon || !coupon.isActive) throw new CouponError("NOT_FOUND");
  if (coupon.validFrom && coupon.validFrom > now) throw new CouponError("NOT_STARTED");
  if (coupon.validUntil && coupon.validUntil <= now) throw new CouponError("EXPIRED");
  if (coupon.kind === "PLAY_OFFER") {
    const offer = coupon.offer;
    if (!offer || !offer.isActive || !offer.plan.isActive) throw new CouponError("NOT_FOUND");
    if (offer.validFrom && offer.validFrom > now) throw new CouponError("NOT_STARTED");
    if (offer.validUntil && offer.validUntil <= now) throw new CouponError("EXPIRED");
  }
  if (coupon.maxRedemptions !== null && coupon.redemptionCount >= coupon.maxRedemptions)
    throw new CouponError("USED_UP");
  const mine = await db.couponRedemption.count({ where: { couponId: coupon.id, userId } });
  if (mine >= coupon.perUserLimit) throw new CouponError("ALREADY_USED");
  if (mine === 0) {
    // A new code for this student: no more than the rules allow per account.
    const used = await db.couponRedemption.findMany({
      where: { userId },
      distinct: ["couponId"],
      select: { couponId: true },
    });
    if (used.length >= policy.discounts.offerCodesPerAccount) throw new CouponError("CODE_LIMIT");
  }

  const rules = eligibility.safeParse(coupon.eligibility ?? {});
  const set = rules.success ? rules.data : {};
  if (Object.keys(set).length === 0) return;
  const [user, profile, targets, paidBefore, active] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true } }),
    db.studentProfile.findUnique({ where: { userId }, select: { districtId: true } }),
    db.userTargetExam.findMany({ where: { userId }, select: { examPaperId: true } }),
    hasPaid(db, userId),
    db.entitlement.count({
      where: { userId, source: "PURCHASE", revokedAt: null, endsAt: { gt: now } },
    }),
  ]);
  const ok = meetsEligibility(
    set,
    {
      id: userId,
      createdAt: user.createdAt,
      districtId: profile?.districtId ?? null,
      paperIds: targets.map((t) => t.examPaperId),
      paidBefore,
      activeNow: active > 0,
    },
    now,
  );
  if (!ok) throw new CouponError("NOT_ELIGIBLE");
}

/** Takes one use of a coupon, atomically: two students can never both get the last one. */
async function takeOne(tx: Tx, coupon: { id: string; maxRedemptions: number | null }) {
  const taken = await tx.coupon.updateMany({
    where: {
      id: coupon.id,
      ...(coupon.maxRedemptions !== null ? { redemptionCount: { lt: coupon.maxRedemptions } } : {}),
    },
    data: { redemptionCount: { increment: 1 } },
  });
  if (taken.count === 0) throw new CouponError("USED_UP");
}

export type RedeemResult =
  | { kind: "FREE_DAYS"; tier: "BASIC" | "PRO"; days: number; endsAt: Date }
  | {
      kind: "PLAY_OFFER";
      code: string;
      planId: string;
      playProductId: string;
      playOfferId: string;
      label: { en: string; as: string | null };
      discountPct: number | null;
      freeDays: number | null;
    };

/**
 * A student enters an offer code. Free-days coupons are used up at once (access granted now).
 * Play-offer coupons are only checked here: the paywall then prices the plans with the code, and
 * the coupon is used when the purchase arrives (`redeemForPurchase`).
 */
export async function redeemCoupon(
  db: Database,
  redis: Redis,
  userId: string,
  rawCode: string,
  policy: ReferralPolicy,
  now = new Date(),
): Promise<RedeemResult> {
  const code = normalizeCode(rawCode);
  const coupon = await findCoupon(db, code);
  await validateCoupon(db, coupon, userId, policy, now);

  if (coupon!.kind === "PLAY_OFFER") {
    const offer = coupon!.offer!;
    return {
      kind: "PLAY_OFFER",
      code,
      planId: offer.plan.id,
      playProductId: offer.plan.playProductId,
      playOfferId: offer.playOfferId,
      label: { en: offer.labelEn, as: offer.labelAs },
      discountPct: offer.discountPct,
      freeDays: offer.freeDays,
    };
  }

  const tier = coupon!.grantTier!;
  const days = coupon!.grantDays!;
  const endsAt = await db.$transaction(async (tx) => {
    // One redemption at a time per student, so the per-student limit can't be raced.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coupon:${userId}`}))`;
    const fresh = await findCoupon(tx, code);
    await validateCoupon(tx, fresh, userId, policy, now);
    await takeOne(tx, fresh!);
    // Free days stack after any free days the student already has from coupons.
    const latest = await tx.entitlement.findFirst({
      where: { userId, source: "COUPON", tier, revokedAt: null, endsAt: { gt: now } },
      orderBy: { endsAt: "desc" },
      select: { endsAt: true },
    });
    const startsAt = latest?.endsAt ?? now;
    const end = new Date(startsAt.getTime() + days * DAY_MS);
    await tx.entitlement.create({
      data: { userId, tier, source: "COUPON", startsAt, endsAt: end, note: `coupon ${code}` },
    });
    await tx.couponRedemption.create({ data: { couponId: fresh!.id, userId } });
    return end;
  });
  await forgetAccess(redis, userId);
  return { kind: "FREE_DAYS", tier, days, endsAt };
}

/**
 * A purchase made with a coupon's offer (alone or combined): records the redemption once,
 * against that purchase. A coupon that no longer validates is skipped: the purchase itself
 * still stands, since Play charged for it.
 */
export async function redeemForPurchase(
  tx: Tx,
  input: { code: string; userId: string; purchaseId: string },
  policy: ReferralPolicy,
  now: Date,
): Promise<boolean> {
  const already = await tx.couponRedemption.count({ where: { purchaseId: input.purchaseId } });
  if (already) return false;
  const coupon = await findCoupon(tx, input.code);
  if (!coupon || coupon.kind !== "PLAY_OFFER") return false;
  try {
    await validateCoupon(tx, coupon, input.userId, policy, now);
    await takeOne(tx, coupon);
  } catch (error) {
    if (error instanceof CouponError) return false;
    throw error;
  }
  await tx.couponRedemption.create({
    data: { couponId: coupon.id, userId: input.userId, purchaseId: input.purchaseId },
  });
  await tx.purchase.update({ where: { id: input.purchaseId }, data: { couponId: coupon.id } });
  return true;
}
