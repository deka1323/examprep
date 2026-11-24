import type { Database, Prisma } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "../redis.ts";
import { forgetAccess } from "./access.ts";

/**
 * Coupons and creator codes. A coupon either unlocks a Play offer at checkout (the discount is
 * Play's, the server only decides who may see it) or grants free days of a tier directly. A
 * coupon linked to a creator also attributes the student to that creator, for the payout report.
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
  })
  .strict();
export type Eligibility = z.infer<typeof eligibility>;

export const COUPON_CODE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");

export type CouponProblem =
  "NOT_FOUND" | "NOT_STARTED" | "EXPIRED" | "USED_UP" | "ALREADY_USED" | "NOT_ELIGIBLE";

export class CouponError extends Error {
  constructor(readonly code: CouponProblem) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;
type Coupon = NonNullable<Awaited<ReturnType<typeof findCoupon>>>;

function findCoupon(db: Database | Tx, code: string) {
  return db.coupon.findUnique({
    where: { code: normalizeCode(code) },
    include: {
      offer: {
        select: {
          id: true,
          playOfferId: true,
          labelEn: true,
          labelAs: true,
          discountPct: true,
          freeDays: true,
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
  return true;
}

/** Everything that must hold before a coupon is used (checked again inside the transaction). */
async function validate(db: Database | Tx, coupon: Coupon | null, userId: string, now: Date) {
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

  const rules = eligibility.safeParse(coupon.eligibility ?? {});
  const set = rules.success ? rules.data : {};
  if (Object.keys(set).length === 0) return;
  const [user, profile, targets, paid, active] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true } }),
    db.studentProfile.findUnique({ where: { userId }, select: { districtId: true } }),
    db.userTargetExam.findMany({ where: { userId }, select: { examPaperId: true } }),
    db.purchase.count({
      where: { userId, state: { notIn: ["PENDING", "REVOKED", "REFUNDED"] } },
    }),
    db.entitlement.count({
      where: { userId, source: "PURCHASE", revokedAt: null, endsAt: { gt: now } },
    }),
  ]);
  const ok = meetsEligibility(
    set,
    {
      createdAt: user.createdAt,
      districtId: profile?.districtId ?? null,
      paperIds: targets.map((t) => t.examPaperId),
      paidBefore: paid > 0,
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

/** First touch wins: a student is credited to the first creator whose code they used. */
async function attribute(tx: Tx, userId: string, creatorId: string | null, code: string) {
  if (!creatorId) return;
  await tx.userAttribution.upsert({
    where: { userId },
    create: { userId, creatorId, inviteCode: code },
    update: {},
  });
  await tx.userAttribution.updateMany({
    where: { userId, creatorId: null },
    data: { creatorId, inviteCode: code },
  });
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
 * A student enters a code. Free-days coupons are used up at once (access granted now). Play-offer
 * coupons are only checked here: the app then checks out with that offer, and the coupon is used
 * when the purchase arrives (`useCouponForPurchase`).
 */
export async function redeemCoupon(
  db: Database,
  redis: Redis,
  userId: string,
  rawCode: string,
  now = new Date(),
): Promise<RedeemResult> {
  const code = normalizeCode(rawCode);
  const coupon = await findCoupon(db, code);
  await validate(db, coupon, userId, now);

  if (coupon!.kind === "PLAY_OFFER") {
    const offer = coupon!.offer!;
    // The creator gets the credit as soon as the code is entered, even if checkout comes later.
    await db.$transaction((tx) => attribute(tx, userId, coupon!.creatorId, code));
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
    await validate(tx, fresh, userId, now);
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
      data: {
        userId,
        tier,
        source: "COUPON",
        startsAt,
        endsAt: end,
        note: `coupon ${code}`,
      },
    });
    await tx.couponRedemption.create({ data: { couponId: fresh!.id, userId } });
    await attribute(tx, userId, fresh!.creatorId, code);
    return end;
  });
  await forgetAccess(redis, userId);
  return { kind: "FREE_DAYS", tier, days, endsAt };
}

/**
 * A purchase made with a coupon's Play offer: records the redemption once, against that
 * purchase. A code that doesn't match what Play says was bought (another plan or offer) is
 * ignored; the purchase itself still stands, since Play charged for it.
 */
export async function useCouponForPurchase(
  tx: Tx,
  input: {
    code: string;
    userId: string;
    purchaseId: string;
    planId: string;
    playOfferId: string | null;
  },
  now: Date,
): Promise<boolean> {
  const already = await tx.couponRedemption.count({ where: { purchaseId: input.purchaseId } });
  if (already) return false;
  const coupon = await findCoupon(tx, input.code);
  if (
    !coupon ||
    coupon.kind !== "PLAY_OFFER" ||
    coupon.offer?.plan.id !== input.planId ||
    coupon.offer.playOfferId !== input.playOfferId
  )
    return false;
  try {
    await validate(tx, coupon, input.userId, now);
    await takeOne(tx, coupon);
  } catch (error) {
    if (error instanceof CouponError) return false;
    throw error;
  }
  await tx.couponRedemption.create({
    data: { couponId: coupon.id, userId: input.userId, purchaseId: input.purchaseId },
  });
  await tx.purchase.update({ where: { id: input.purchaseId }, data: { couponId: coupon.id } });
  await attribute(tx, input.userId, coupon.creatorId, coupon.code);
  return true;
}

/**
 * Where a student came from: the Play install referrer (UTM parameters, plus `code` for a
 * creator's code) or a link they opened. Recorded once; later calls only fill in the blanks.
 */
export async function recordAttribution(
  db: Database,
  userId: string,
  input: { installReferrer?: string | null; code?: string | null },
) {
  const params = new URLSearchParams(input.installReferrer ?? "");
  const code = normalizeCode(input.code ?? params.get("code") ?? "") || null;
  const creator = code
    ? await db.coupon.findUnique({ where: { code }, select: { creatorId: true } })
    : null;
  const data = {
    installReferrer: input.installReferrer?.slice(0, 500) ?? null,
    utmSource: params.get("utm_source")?.slice(0, 100) ?? null,
    utmMedium: params.get("utm_medium")?.slice(0, 100) ?? null,
    utmCampaign: params.get("utm_campaign")?.slice(0, 100) ?? null,
    inviteCode: code,
    creatorId: creator?.creatorId ?? null,
  };
  const existing = await db.userAttribution.findUnique({ where: { userId } });
  if (!existing) {
    await db.userAttribution.create({ data: { userId, ...data } });
    return;
  }
  const blanks = Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) => value !== null && existing[key as keyof typeof existing] === null,
    ),
  );
  if (Object.keys(blanks).length)
    await db.userAttribution.update({ where: { userId }, data: blanks });
}
