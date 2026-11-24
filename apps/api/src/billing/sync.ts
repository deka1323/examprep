import type { Database, Prisma } from "@examprep/db";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { forgetAccess } from "./access.ts";
import { useCouponForPurchase } from "./coupons.ts";
import type { PlayApi, ProductKind, PurchaseState } from "./play.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export class PurchaseError extends Error {
  constructor(
    readonly code:
      | "UNKNOWN_TOKEN"
      | "UNKNOWN_PLAN"
      | "WRONG_ACCOUNT"
      | "TOKEN_IN_USE"
      | "PAPER_REQUIRED"
      | "UNKNOWN_PAPER",
    message: string,
  ) {
    super(message);
  }
}

/** States in which the student keeps access until the period ends. */
const PAID_STATES: PurchaseState[] = ["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"];

/**
 * The access a purchase gives: from its start to the end of the paid period. Canceled
 * subscriptions keep access until they lapse; on hold, paused, expired, refunded and revoked
 * ones give none.
 */
export function accessWindow(
  purchase: { state: PurchaseState; startsAt: Date | null; expiresAt: Date | null },
  now: Date,
): { startsAt: Date; endsAt: Date } | null {
  if (!PAID_STATES.includes(purchase.state) || !purchase.expiresAt) return null;
  if (purchase.expiresAt <= now) return null;
  return { startsAt: purchase.startsAt ?? now, endsAt: purchase.expiresAt };
}

/**
 * When an exam pass ends: a week after the paper's last scheduled exam date, so results and
 * answer keys can still be studied. With no date announced yet, a year. Never less than 30 days.
 */
export async function examPassEnd(db: Database, examPaperId: string | null, start: Date) {
  const fallback = new Date(start.getTime() + 365 * DAY_MS);
  if (!examPaperId) return fallback;
  const paper = await db.examPaper.findUnique({
    where: { id: examPaperId },
    select: { examId: true },
  });
  if (!paper) return fallback;
  const last = await db.examEvent.findFirst({
    where: {
      type: "EXAM",
      startsAt: { gt: start },
      OR: [{ examPaperId: null }, { examPaperId }],
      cycle: { examId: paper.examId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
    },
    orderBy: { startsAt: "desc" },
    select: { startsAt: true, endsAt: true },
  });
  if (!last) return fallback;
  const end = new Date((last.endsAt ?? last.startsAt).getTime() + 7 * DAY_MS);
  return new Date(Math.max(end.getTime(), start.getTime() + 30 * DAY_MS));
}

type Tx = Prisma.TransactionClient;

/** Ends (or revokes) the entitlement a purchase gave. */
async function endEntitlement(tx: Tx, purchaseId: string, now: Date, revoke: boolean) {
  await tx.entitlement.updateMany({
    where: { purchaseId, endsAt: { gt: now } },
    data: { endsAt: now, ...(revoke ? { revokedAt: now } : {}) },
  });
}

export interface SyncInput {
  kind: ProductKind;
  productId: string;
  token: string;
  /** The student reporting the purchase (null when Play notifies the server). */
  userId: string | null;
  /** For single-exam plans whose paper the student chooses at checkout. */
  examPaperId?: string | null;
  /** The coupon whose Play offer the student checked out with. */
  couponCode?: string | null;
}

/**
 * Asks Play about a purchase token and brings the purchase and its entitlement up to date.
 * Idempotent: the app reporting a purchase, Play's notifications and the daily reconcile all
 * end up here, in any order and any number of times.
 */
export async function syncPurchase(
  deps: { db: Database; redis: Redis; play: PlayApi; logger?: Logger },
  input: SyncInput,
  now = new Date(),
) {
  const { db, redis, play } = deps;
  const remote = await play.getPurchase(input.kind, input.productId, input.token);
  if (!remote) throw new PurchaseError("UNKNOWN_TOKEN", "Play does not know this purchase");

  const existing = await db.purchase.findUnique({
    where: { purchaseToken: input.token },
    select: { id: true, userId: true, examPaperId: true, expiresAt: true, planId: true },
  });
  // The app sets the student's id as obfuscatedAccountId at checkout, so a token can only ever
  // be claimed by the account that paid.
  const owner = existing?.userId ?? remote.accountId;
  if (!owner) throw new PurchaseError("WRONG_ACCOUNT", "purchase has no account id");
  if (input.userId && remote.accountId && remote.accountId !== input.userId)
    throw new PurchaseError("WRONG_ACCOUNT", "purchase belongs to another account");
  if (input.userId && existing && existing.userId !== input.userId)
    throw new PurchaseError("TOKEN_IN_USE", "purchase already belongs to another account");

  const plan = await db.plan.findFirst({
    where:
      remote.kind === "subs"
        ? { playProductId: remote.productId, playBasePlanId: remote.basePlanId }
        : { playProductId: remote.productId, playBasePlanId: null },
  });
  if (!plan) throw new PurchaseError("UNKNOWN_PLAN", `no plan for ${remote.productId}`);

  // Which paper a single-exam plan covers: fixed by the plan, else chosen at checkout (once).
  let examPaperId: string | null = null;
  if (plan.scope === "SINGLE_EXAM") {
    examPaperId = plan.examPaperId ?? existing?.examPaperId ?? input.examPaperId ?? null;
    if (!examPaperId) throw new PurchaseError("PAPER_REQUIRED", "choose the exam paper");
    if (!existing?.examPaperId && !plan.examPaperId) {
      const paper = await db.examPaper.count({ where: { id: examPaperId } });
      if (!paper) throw new PurchaseError("UNKNOWN_PAPER", "no such exam paper");
    }
  }

  // One-time exam passes have no expiry in Play: it is fixed on first activation.
  let expiresAt = remote.expiresAt;
  if (remote.kind === "inapp") {
    expiresAt =
      existing?.expiresAt ??
      (remote.state === "ACTIVE"
        ? await examPassEnd(db, examPaperId, remote.startsAt ?? now)
        : null);
  }

  const offer = remote.offerId
    ? await db.playOffer.findUnique({
        where: { planId_playOfferId: { planId: plan.id, playOfferId: remote.offerId } },
        select: { id: true },
      })
    : null;

  const data = {
    planId: plan.id,
    offerId: offer?.id ?? null,
    examPaperId,
    orderId: remote.orderId,
    linkedPurchaseToken: remote.linkedPurchaseToken,
    state: remote.state,
    autoRenewing: remote.autoRenewing,
    acknowledged: remote.acknowledged,
    pricePaise: remote.priceMicros != null ? Math.round(remote.priceMicros / 10_000) : null,
    currency: remote.currency,
    startsAt: remote.startsAt,
    expiresAt,
    raw: remote.raw as Prisma.InputJsonValue,
  };

  const purchase = await db.$transaction(async (tx) => {
    const row = await tx.purchase.upsert({
      where: { purchaseToken: input.token },
      create: { ...data, userId: owner, purchaseToken: input.token },
      update: data,
      select: { id: true, userId: true, state: true, expiresAt: true },
    });

    const window = accessWindow({ ...remote, expiresAt }, now);
    if (window) {
      const current = await tx.entitlement.findFirst({
        where: { purchaseId: row.id },
        select: { id: true },
      });
      const grant = {
        tier: plan.tier,
        examPaperId,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        revokedAt: null,
      };
      if (current) await tx.entitlement.update({ where: { id: current.id }, data: grant });
      else
        await tx.entitlement.create({
          data: { ...grant, userId: owner, source: "PURCHASE", purchaseId: row.id },
        });
    } else {
      await endEntitlement(tx, row.id, now, ["REVOKED", "REFUNDED"].includes(remote.state));
    }

    if (input.couponCode && input.userId) {
      await useCouponForPurchase(
        tx,
        {
          code: input.couponCode,
          userId: owner,
          purchaseId: row.id,
          planId: plan.id,
          playOfferId: remote.offerId,
        },
        now,
      );
    }

    // An upgrade or downgrade replaces the old subscription: it stops giving access now.
    if (remote.linkedPurchaseToken) {
      const old = await tx.purchase.findUnique({
        where: { purchaseToken: remote.linkedPurchaseToken },
        select: { id: true },
      });
      if (old) {
        await tx.purchase.update({ where: { id: old.id }, data: { state: "EXPIRED" } });
        await endEntitlement(tx, old.id, now, false);
      }
    }
    return row;
  });
  await forgetAccess(redis, owner);

  // Play refunds purchases that are not acknowledged within three days. Acknowledge once the
  // entitlement exists; a failure here is retried by the daily reconcile.
  if (!remote.acknowledged && remote.state !== "PENDING" && PAID_STATES.includes(remote.state)) {
    try {
      await play.acknowledge(remote.kind, remote.productId, input.token);
      await db.purchase.update({ where: { id: purchase.id }, data: { acknowledged: true } });
    } catch (error) {
      deps.logger?.warn({ err: error, purchaseId: purchase.id }, "acknowledge failed");
    }
  }

  return {
    purchaseId: purchase.id,
    userId: purchase.userId,
    state: purchase.state,
    tier: plan.tier,
    examPaperId,
    expiresAt: purchase.expiresAt,
    test: remote.test,
  };
}

/** A voided purchase (refund or chargeback): access ends at once. */
export async function voidPurchase(db: Database, redis: Redis, token: string, now = new Date()) {
  const purchase = await db.purchase.findUnique({
    where: { purchaseToken: token },
    select: { id: true, userId: true },
  });
  if (!purchase) return false;
  await db.$transaction(async (tx) => {
    await tx.purchase.update({ where: { id: purchase.id }, data: { state: "REFUNDED" } });
    await endEntitlement(tx, purchase.id, now, true);
  });
  await forgetAccess(redis, purchase.userId);
  return true;
}

/**
 * Daily safety net for missed notifications: re-checks purchases that are due to renew or lapse,
 * still pending, or not yet acknowledged.
 */
export async function reconcilePurchases(
  deps: { db: Database; redis: Redis; play: PlayApi; logger: Logger },
  now = new Date(),
) {
  const soon = new Date(now.getTime() + DAY_MS);
  const rows = await deps.db.purchase.findMany({
    where: {
      OR: [
        { state: { in: ["ACTIVE", "IN_GRACE_PERIOD", "CANCELED"] }, expiresAt: { lte: soon } },
        { state: { in: ["PENDING", "ON_HOLD", "PAUSED"] } },
        { acknowledged: false, state: { in: ["ACTIVE", "IN_GRACE_PERIOD"] } },
      ],
    },
    select: { purchaseToken: true, plan: { select: { playProductId: true, billing: true } } },
    take: 1000,
  });
  let checked = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      await syncPurchase(deps, {
        kind: row.plan.billing === "SUBSCRIPTION" ? "subs" : "inapp",
        productId: row.plan.playProductId,
        token: row.purchaseToken,
        userId: null,
      });
      checked++;
    } catch (error) {
      failed++;
      deps.logger.warn({ err: error }, "purchase reconcile failed");
    }
  }
  return { checked, failed };
}
