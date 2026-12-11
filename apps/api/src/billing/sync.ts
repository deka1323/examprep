import type { Database, Prisma, PurchaseEventSource } from "@examprep/db";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { forgetAccess } from "./access.ts";
import { redeemForPurchase } from "./coupons.ts";
import type { PlayApi, ProductKind, PurchaseState } from "./play.ts";
import { readPolicy } from "./policy.ts";
import { checkPurchasedOffer, offerPrice } from "./pricing.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export class PurchaseError extends Error {
  constructor(
    readonly code:
      | "UNKNOWN_TOKEN"
      | "UNKNOWN_PLAN"
      | "WRONG_ACCOUNT"
      | "TOKEN_IN_USE"
      | "ACCOUNT_DELETED"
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

/** Pro lasts this long after the student's last exam, so results and answer keys can be studied. */
export const PASS_AFTER_EXAM_DAYS = 15;
/** With no exam date announced yet. */
export const PASS_NO_DATE_DAYS = 365;
/** Never shorter than this, and never longer than the cap, even if exams keep moving. */
export const PASS_MIN_DAYS = 30;
export const PASS_MAX_DAYS = 548;

/** The last scheduled exam date of these papers after `after` (null when none is announced). */
async function lastExamDate(db: Database, paperIds: string[], after: Date) {
  if (!paperIds.length) return null;
  const papers = await db.examPaper.findMany({
    where: { id: { in: paperIds } },
    select: { id: true, examId: true },
  });
  let last: Date | null = null;
  for (const paper of papers) {
    const event = await db.examEvent.findFirst({
      where: {
        type: "EXAM",
        startsAt: { gt: after },
        OR: [{ examPaperId: null }, { examPaperId: paper.id }],
        cycle: { examId: paper.examId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
      },
      orderBy: { startsAt: "desc" },
      select: { startsAt: true, endsAt: true },
    });
    const end = event ? (event.endsAt ?? event.startsAt) : null;
    if (end && (!last || end > last)) last = end;
  }
  return last;
}

/**
 * When an exam pass ends: 15 days after the last exam it is for. A single-exam pass follows its
 * paper; an all-exams pass (Pro) follows every exam the student has chosen. With no date
 * announced yet, a year. Never less than 30 days, never more than 18 months.
 */
export async function examPassEnd(
  db: Database,
  examPaperId: string | null,
  start: Date,
  userId?: string,
) {
  let paperIds = examPaperId ? [examPaperId] : [];
  if (!examPaperId && userId) {
    const targets = await db.userTargetExam.findMany({
      where: { userId },
      select: { examPaperId: true },
    });
    paperIds = targets.map((t) => t.examPaperId);
  }
  const last = await lastExamDate(db, paperIds, start);
  const end = last
    ? new Date(last.getTime() + PASS_AFTER_EXAM_DAYS * DAY_MS)
    : new Date(start.getTime() + PASS_NO_DATE_DAYS * DAY_MS);
  const min = start.getTime() + PASS_MIN_DAYS * DAY_MS;
  const max = start.getTime() + PASS_MAX_DAYS * DAY_MS;
  return new Date(Math.min(max, Math.max(min, end.getTime())));
}

type Tx = Prisma.TransactionClient;

/** One line of a purchase's timeline (never fails the caller: the log is for people, not logic). */
export async function logPurchaseEvent(
  db: Database | Tx,
  event: {
    purchaseToken: string;
    purchaseId?: string | null;
    source: PurchaseEventSource;
    type: string;
    state?: PurchaseState | null;
    actorId?: string | null;
    detail?: unknown;
  },
) {
  try {
    const purchaseId =
      event.purchaseId ??
      (
        await db.purchase.findUnique({
          where: { purchaseToken: event.purchaseToken },
          select: { id: true },
        })
      )?.id ??
      null;
    await db.purchaseEvent.create({
      data: {
        purchaseToken: event.purchaseToken,
        purchaseId,
        source: event.source,
        type: event.type,
        state: event.state ?? null,
        actorId: event.actorId ?? null,
        detail: (event.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  } catch {
    // A missing timeline line must never undo a payment.
  }
}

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
  /** Who asked: the app, a Play notification, the reconcile job or staff (for the timeline). */
  source?: PurchaseEventSource;
  actorId?: string | null;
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
  const source = input.source ?? (input.userId ? "APP" : "RECONCILE");
  const remote = await play.getPurchase(input.kind, input.productId, input.token);
  if (!remote) {
    await logPurchaseEvent(db, {
      purchaseToken: input.token,
      source,
      type: "unknown_token",
      actorId: input.actorId,
      detail: { productId: input.productId },
    });
    throw new PurchaseError("UNKNOWN_TOKEN", "Play does not know this purchase");
  }

  const existing = await db.purchase.findUnique({
    where: { purchaseToken: input.token },
    select: {
      id: true,
      userId: true,
      examPaperId: true,
      expiresAt: true,
      planId: true,
      createdAt: true,
    },
  });
  // The student deleted their account: the record is kept, but it gives nobody access.
  if (existing && existing.userId === null)
    throw new PurchaseError("ACCOUNT_DELETED", "the account that paid was deleted");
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
        ? await examPassEnd(db, examPaperId, remote.startsAt ?? now, owner)
        : null);
  }

  const offer = remote.offerId
    ? await db.playOffer.findUnique({
        where: { planId_playOfferId: { planId: plan.id, playOfferId: remote.offerId } },
        select: { id: true, pricePaise: true, discountPct: true },
      })
    : null;

  // Play gives no price for one-time products: it is the offer's price, else the plan's.
  const pricePaise =
    remote.priceMicros != null
      ? Math.round(remote.priceMicros / 10_000)
      : remote.kind === "inapp"
        ? offer
          ? offerPrice(plan.displayPricePaise, offer)
          : plan.displayPricePaise
        : null;
  // Was the discount one this student could have chosen? Checked when the app reports a new
  // purchase (the paywall's code is known then); an unexpected offer is flagged, not refused.
  const checkOffer =
    Boolean(input.userId) &&
    (!existing || existing.createdAt.getTime() > now.getTime() - 60 * 60 * 1000);
  const policy = checkOffer ? await readPolicy(db, redis) : null;

  const data = {
    planId: plan.id,
    offerId: offer?.id ?? null,
    examPaperId,
    orderId: remote.orderId,
    linkedPurchaseToken: remote.linkedPurchaseToken,
    state: remote.state,
    autoRenewing: remote.autoRenewing,
    acknowledged: remote.acknowledged,
    pricePaise,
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

    let unexpectedOffer = false;
    if (policy && (remote.offerId || input.couponCode)) {
      const check = await checkPurchasedOffer(
        tx,
        {
          userId: owner,
          planId: plan.id,
          purchaseId: row.id,
          playOfferId: remote.offerId,
          couponCode: input.couponCode ?? null,
        },
        policy,
        now,
      );
      unexpectedOffer = !check.expected;
      if (check.couponCode)
        await redeemForPurchase(
          tx,
          { code: check.couponCode, userId: owner, purchaseId: row.id },
          policy,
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
    return { ...row, unexpectedOffer };
  });
  await forgetAccess(redis, owner);
  if (purchase.unexpectedOffer)
    await logPurchaseEvent(db, {
      purchaseToken: input.token,
      purchaseId: purchase.id,
      source,
      type: "offer_unexpected",
      detail: { playOfferId: remote.offerId, couponCode: input.couponCode ?? null },
    });
  await logPurchaseEvent(db, {
    purchaseToken: input.token,
    purchaseId: purchase.id,
    source,
    type: "verified",
    state: remote.state,
    actorId: input.actorId,
    detail: {
      orderId: remote.orderId,
      productId: remote.productId,
      priceMicros: remote.priceMicros,
      currency: remote.currency,
      expiresAt,
      test: remote.test,
    },
  });

  // Play refunds purchases that are not acknowledged within three days. Acknowledge once the
  // entitlement exists; a failure here is retried by the daily reconcile.
  if (!remote.acknowledged && remote.state !== "PENDING" && PAID_STATES.includes(remote.state)) {
    try {
      await play.acknowledge(remote.kind, remote.productId, input.token);
      await db.purchase.update({ where: { id: purchase.id }, data: { acknowledged: true } });
      await logPurchaseEvent(db, {
        purchaseToken: input.token,
        purchaseId: purchase.id,
        source,
        type: "acknowledged",
      });
    } catch (error) {
      deps.logger?.warn({ err: error, purchaseId: purchase.id }, "acknowledge failed");
      await logPurchaseEvent(db, {
        purchaseToken: input.token,
        purchaseId: purchase.id,
        source,
        type: "acknowledge_failed",
        detail: { message: error instanceof Error ? error.message : String(error) },
      });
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
export async function voidPurchase(
  db: Database,
  redis: Redis,
  token: string,
  now = new Date(),
  source: PurchaseEventSource = "RTDN",
  detail?: unknown,
) {
  const purchase = await db.purchase.findUnique({
    where: { purchaseToken: token },
    select: { id: true, userId: true, state: true },
  });
  if (!purchase) return false;
  if (purchase.state === "REFUNDED") return false;
  await db.$transaction(async (tx) => {
    await tx.purchase.update({ where: { id: purchase.id }, data: { state: "REFUNDED" } });
    await endEntitlement(tx, purchase.id, now, true);
  });
  if (purchase.userId) await forgetAccess(redis, purchase.userId);
  await logPurchaseEvent(db, {
    purchaseToken: token,
    purchaseId: purchase.id,
    source,
    type: "voided",
    state: "REFUNDED",
    detail,
  });
  return true;
}

/**
 * Exams move. Each active exam pass is checked against the exam dates again and extended when
 * the last exam is now later (never shortened, never past the 18-month cap).
 */
export async function extendExamPasses(deps: { db: Database; redis: Redis }, now = new Date()) {
  const { db, redis } = deps;
  const passes = await db.purchase.findMany({
    where: {
      plan: { billing: "EXAM_PASS" },
      state: "ACTIVE",
      expiresAt: { gt: now },
      userId: { not: null },
    },
    select: {
      id: true,
      userId: true,
      purchaseToken: true,
      examPaperId: true,
      startsAt: true,
      createdAt: true,
      expiresAt: true,
    },
    take: 5000,
  });
  let extended = 0;
  for (const pass of passes) {
    const start = pass.startsAt ?? pass.createdAt;
    const userId = pass.userId!;
    const end = await examPassEnd(db, pass.examPaperId, start, userId);
    if (!pass.expiresAt || end <= pass.expiresAt) continue;
    await db.$transaction(async (tx) => {
      await tx.purchase.update({ where: { id: pass.id }, data: { expiresAt: end } });
      await tx.entitlement.updateMany({
        where: { purchaseId: pass.id, revokedAt: null },
        data: { endsAt: end },
      });
    });
    await forgetAccess(redis, userId);
    await logPurchaseEvent(db, {
      purchaseToken: pass.purchaseToken,
      purchaseId: pass.id,
      source: "RECONCILE",
      type: "extended",
      detail: { from: pass.expiresAt, to: end },
    });
    extended++;
  }
  return { extended };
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
      // A deleted account's purchases are kept as records only.
      userId: { not: null },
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
        source: "RECONCILE",
      });
      checked++;
    } catch (error) {
      failed++;
      deps.logger.warn({ err: error }, "purchase reconcile failed");
    }
  }
  // Refunds and chargebacks whose notification was missed (the last three days, overlapping).
  let voided = 0;
  if (deps.play.listVoided) {
    try {
      for (const v of await deps.play.listVoided(new Date(now.getTime() - 3 * DAY_MS)))
        if (await voidPurchase(deps.db, deps.redis, v.purchaseToken, now, "RECONCILE", v)) voided++;
    } catch (error) {
      deps.logger.warn({ err: error }, "voided purchases check failed");
    }
  }
  const { extended } = await extendExamPasses(deps, now);
  return { checked, failed, voided, extended };
}
