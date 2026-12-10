import { Prisma, type Database, type PurchaseState } from "@examprep/db";
import { z } from "zod";

import { BillingUnavailable, type PlayApi } from "../billing/play.ts";
import {
  logPurchaseEvent,
  PurchaseError,
  reconcilePurchases,
  syncPurchase,
  voidPurchase,
} from "../billing/sync.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { audit } from "./audit.ts";
import type { AdminApp } from "./context.ts";
import { readBody } from "./http.ts";

/**
 * Payments in the admin panel: every Google Play purchase with its timeline, totals by day, week
 * or month, refunds, a re-check with Play, and the reconcile on demand. Play is the source of
 * truth for money; these screens show what Play told us and what the student got for it.
 */

const uuid = z.uuid();
const STATES = [
  "PENDING",
  "ACTIVE",
  "IN_GRACE_PERIOD",
  "ON_HOLD",
  "PAUSED",
  "CANCELED",
  "EXPIRED",
  "REFUNDED",
  "REVOKED",
] as const satisfies readonly PurchaseState[];

/** Google's service fee on the first US$1M a year, for the "you receive" estimate. */
const PLAY_FEE = 0.15;

const listQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  state: z.enum(STATES).optional(),
  /** Phone, name, order id, purchase id or user id. */
  q: z.string().trim().max(100).optional(),
  test: z.enum(["include", "exclude", "only"]).default("exclude"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});

/** A Play test purchase (licence testers): kept, but out of the money totals by default. */
const IS_TEST = Prisma.sql`(p.raw->>'purchaseType' = '0' OR p.raw ? 'testPurchase')`;

/** IST day boundaries for a date range (inclusive). */
function range(from?: string, to?: string) {
  return {
    from: from ? new Date(`${from}T00:00:00+05:30`) : new Date("2000-01-01T00:00:00Z"),
    to: to ? new Date(`${to}T23:59:59.999+05:30`) : new Date("2999-01-01T00:00:00Z"),
  };
}

function filters(q: z.infer<typeof listQuery>) {
  const { from, to } = range(q.from, q.to);
  const parts = [Prisma.sql`p.created_at BETWEEN ${from} AND ${to}`];
  if (q.state) parts.push(Prisma.sql`p.state = ${q.state}::"PurchaseState"`);
  if (q.test === "exclude") parts.push(Prisma.sql`NOT ${IS_TEST}`);
  if (q.test === "only") parts.push(IS_TEST);
  if (q.q) {
    const text = `%${q.q}%`;
    const digits = q.q.replace(/\D/g, "");
    parts.push(Prisma.sql`(
      p.order_id ILIKE ${text}
      OR p.id::text = ${q.q} OR p.user_id::text = ${q.q}
      OR sp.display_name ILIKE ${text}
      ${digits.length >= 4 ? Prisma.sql`OR u.phone_number LIKE ${`%${digits}%`}` : Prisma.empty}
    )`);
  }
  return Prisma.join(parts, " AND ");
}

interface Row {
  id: string;
  user_id: string;
  phone: string | null;
  name: string | null;
  plan: string;
  plan_code: string;
  exam_paper: string | null;
  order_id: string | null;
  state: PurchaseState;
  price_paise: number | null;
  currency: string | null;
  acknowledged: boolean;
  is_test: boolean;
  starts_at: Date | null;
  expires_at: Date | null;
  refunded_at: Date | null;
  created_at: Date;
}

async function listRows(db: Database, q: z.infer<typeof listQuery>, limit: number, offset: number) {
  return db.$queryRaw<Row[]>`
    SELECT p.id::text, p.user_id::text, u.phone_number AS phone, sp.display_name AS name,
           pl.name_en AS plan, pl.code AS plan_code, ep.name_en AS exam_paper, p.order_id,
           p.state, p.price_paise, p.currency, p.acknowledged, ${IS_TEST} AS is_test,
           p.starts_at, p.expires_at, p.refunded_at, p.created_at
      FROM purchases p
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN student_profiles sp ON sp.user_id = p.user_id
      JOIN plans pl ON pl.id = p.plan_id
      LEFT JOIN exam_papers ep ON ep.id = p.exam_paper_id
     WHERE ${filters(q)}
     ORDER BY p.created_at DESC
     LIMIT ${limit} OFFSET ${offset}`;
}

const csvCell = (v: unknown) => {
  const text = v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : String(v);
  // Quote everything, and stop spreadsheet formulas.
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export function registerPayments(
  app: AdminApp,
  deps: { db: Database; redis: Redis; play: PlayApi; logger: Logger },
) {
  const { db, redis, play } = deps;

  /** Money only the owner role moves. */
  const isOwner = (role: string | null) => role === "admin";

  // ---- Totals ---------------------------------------------------------------------------------
  app.get("/payments/summary", async (c) => {
    const q = z
      .object({
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        group: z.enum(["day", "week", "month"]).default("day"),
        test: z.enum(["include", "exclude", "only"]).default("exclude"),
      })
      .safeParse(c.req.query());
    if (!q.success) return c.json({ error: "VALIDATION" }, 400);
    const { from, to } = range(q.data.from, q.data.to);
    const unit = Prisma.raw(`'${q.data.group}'`);
    const testFilter =
      q.data.test === "exclude"
        ? Prisma.sql`AND NOT ${IS_TEST}`
        : q.data.test === "only"
          ? Prisma.sql`AND ${IS_TEST}`
          : Prisma.empty;
    const paid = Prisma.sql`p.state <> 'PENDING'`;
    const series = await db.$queryRaw<
      Array<{
        period: Date;
        sales: bigint;
        gross: bigint | null;
        refunds: bigint;
        refunded: bigint | null;
        pending: bigint;
      }>
    >`
      SELECT date_trunc(${unit}, p.created_at AT TIME ZONE 'Asia/Kolkata') AS period,
             count(*) FILTER (WHERE ${paid}) AS sales,
             sum(p.price_paise) FILTER (WHERE ${paid}) AS gross,
             count(*) FILTER (WHERE p.state IN ('REFUNDED', 'REVOKED')) AS refunds,
             sum(p.price_paise) FILTER (WHERE p.state IN ('REFUNDED', 'REVOKED')) AS refunded,
             count(*) FILTER (WHERE p.state = 'PENDING') AS pending
        FROM purchases p
       WHERE p.created_at BETWEEN ${from} AND ${to} ${testFilter}
       GROUP BY 1 ORDER BY 1`;
    const [problems, activePro] = await Promise.all([
      db.purchaseEvent.count({
        where: {
          createdAt: { gte: from, lte: to },
          type: { in: ["unknown_token", "acknowledge_failed", "error", "refund_failed"] },
        },
      }),
      db.entitlement.count({
        where: {
          tier: "PRO",
          revokedAt: null,
          startsAt: { lte: new Date() },
          endsAt: { gt: new Date() },
        },
      }),
    ]);
    const rows = series.map((r) => ({
      period: r.period.toISOString().slice(0, 10),
      sales: Number(r.sales),
      grossPaise: Number(r.gross ?? 0),
      refunds: Number(r.refunds),
      refundedPaise: Number(r.refunded ?? 0),
      pending: Number(r.pending),
    }));
    const sum = (k: "sales" | "grossPaise" | "refunds" | "refundedPaise" | "pending") =>
      rows.reduce((n, r) => n + r[k], 0);
    const gross = sum("grossPaise");
    const refunded = sum("refundedPaise");
    return c.json({
      series: rows,
      totals: {
        sales: sum("sales"),
        grossPaise: gross,
        refunds: sum("refunds"),
        refundedPaise: refunded,
        netPaise: gross - refunded,
        // An estimate: Google deducts its fee before paying out.
        estimatedPayoutPaise: Math.round((gross - refunded) * (1 - PLAY_FEE)),
        pending: sum("pending"),
        problems,
        activePro,
      },
      playFee: PLAY_FEE,
    });
  });

  // ---- The list -------------------------------------------------------------------------------
  app.get("/payments", async (c) => {
    const q = listQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "VALIDATION", issues: q.error.issues }, 400);
    const [rows, [count]] = await Promise.all([
      listRows(db, q.data, q.data.pageSize, (q.data.page - 1) * q.data.pageSize),
      db.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*) AS n FROM purchases p
          LEFT JOIN users u ON u.id = p.user_id
          LEFT JOIN student_profiles sp ON sp.user_id = p.user_id
         WHERE ${filters(q.data)}`,
    ]);
    return c.json({ items: rows, total: Number(count?.n ?? 0), page: q.data.page });
  });

  app.get("/payments/export.csv", async (c) => {
    const q = listQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "VALIDATION" }, 400);
    const rows = await listRows(db, q.data, 50_000, 0);
    const head = [
      "created_at",
      "order_id",
      "purchase_id",
      "phone",
      "name",
      "plan",
      "exam_paper",
      "state",
      "amount_inr",
      "test",
      "pro_from",
      "pro_until",
      "refunded_at",
    ];
    const lines = rows.map((r) =>
      [
        r.created_at,
        r.order_id,
        r.id,
        r.phone,
        r.name,
        r.plan,
        r.exam_paper,
        r.state,
        r.price_paise === null ? null : (r.price_paise / 100).toFixed(2),
        r.is_test,
        r.starts_at,
        r.expires_at,
        r.refunded_at,
      ]
        .map(csvCell)
        .join(","),
    );
    await audit(db, {
      actorId: c.get("staff").id,
      action: "payments.export",
      entity: "purchases",
      entityId: "export",
      after: { ...q.data, rows: rows.length },
    });
    return c.body([head.join(","), ...lines].join("\n"), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payments-${new Date().toISOString().slice(0, 10)}.csv"`,
    });
  });

  // ---- One purchase ---------------------------------------------------------------------------
  app.get("/payments/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const purchase = await db.purchase.findUnique({
      where: { id: id.data },
      include: {
        plan: { select: { code: true, nameEn: true, billing: true, playProductId: true } },
        examPaper: { select: { nameEn: true } },
        user: {
          select: {
            id: true,
            phoneNumber: true,
            createdAt: true,
            profile: { select: { displayName: true } },
          },
        },
        entitlements: { orderBy: { createdAt: "asc" } },
        events: { orderBy: { createdAt: "asc" } },
        coupon: { select: { code: true } },
      },
    });
    if (!purchase) return c.json({ error: "NOT_FOUND" }, 404);
    const { purchaseToken, ...rest } = purchase;
    // The token is a credential for this purchase: show only its end.
    return c.json({ ...rest, purchaseTokenEnd: purchaseToken.slice(-8) });
  });

  /** Ask Play again and bring the purchase and the student's access up to date. */
  app.post("/payments/:id/recheck", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const purchase = await db.purchase.findUnique({
      where: { id: id.data },
      select: { purchaseToken: true, plan: { select: { playProductId: true, billing: true } } },
    });
    if (!purchase) return c.json({ error: "NOT_FOUND" }, 404);
    try {
      const result = await syncPurchase(deps, {
        kind: purchase.plan.billing === "SUBSCRIPTION" ? "subs" : "inapp",
        productId: purchase.plan.playProductId,
        token: purchase.purchaseToken,
        userId: null,
        source: "ADMIN",
        actorId: c.get("staff").id,
      });
      return c.json({ state: result.state, expiresAt: result.expiresAt });
    } catch (error) {
      if (error instanceof BillingUnavailable)
        return c.json(
          { error: "BILLING_UNAVAILABLE", message: "Play is not configured here" },
          503,
        );
      if (error instanceof PurchaseError)
        return c.json({ error: error.code, message: error.message }, 422);
      throw error;
    }
  });

  /**
   * Refund through Play and end the student's Pro. Owner only, with a reason. Under the refund
   * policy this is for duplicate payments and payments whose Pro never worked.
   */
  app.post("/payments/:id/refund", async (c) => {
    const staff = c.get("staff");
    if (!isOwner(staff.role))
      return c.json({ error: "FORBIDDEN", message: "only the owner can refund" }, 403);
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({
          reason: z.enum(["DUPLICATE", "NOT_ACTIVATED", "TECHNICAL", "OTHER"]),
          note: z.string().trim().min(3).max(500),
          /** The order id typed again, so a refund is never one stray click. */
          confirmOrderId: z.string().trim().min(1),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const purchase = await db.purchase.findUnique({
      where: { id: id.data },
      select: { id: true, purchaseToken: true, orderId: true, state: true, userId: true },
    });
    if (!purchase) return c.json({ error: "NOT_FOUND" }, 404);
    if (!purchase.orderId) return c.json({ error: "NO_ORDER", message: "no Play order id" }, 422);
    if (body.data.confirmOrderId !== purchase.orderId)
      return c.json({ error: "CONFIRM_MISMATCH", message: "the order id does not match" }, 422);
    if (purchase.state === "REFUNDED" || purchase.state === "REVOKED")
      return c.json({ error: "ALREADY_REFUNDED" }, 409);
    if (!play.refund) return c.json({ error: "BILLING_UNAVAILABLE" }, 503);
    try {
      await play.refund(purchase.orderId, true);
    } catch (error) {
      await logPurchaseEvent(db, {
        purchaseToken: purchase.purchaseToken,
        purchaseId: purchase.id,
        source: "ADMIN",
        type: "refund_failed",
        actorId: staff.id,
        detail: { message: error instanceof Error ? error.message : String(error) },
      });
      if (error instanceof BillingUnavailable)
        return c.json(
          { error: "BILLING_UNAVAILABLE", message: "Play is not configured here" },
          503,
        );
      deps.logger.error({ err: error, purchaseId: purchase.id }, "play refund failed");
      return c.json({ error: "PLAY_ERROR", message: "Play did not accept the refund" }, 502);
    }
    const now = new Date();
    await db.$transaction(async (tx) => {
      await tx.purchase.update({
        where: { id: purchase.id },
        data: { refundedAt: now, refundReason: `${body.data.reason}: ${body.data.note}` },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "purchase.refund",
        entity: "purchase",
        entityId: purchase.id,
        before: { state: purchase.state },
        after: { reason: body.data.reason, note: body.data.note },
      });
    });
    await logPurchaseEvent(db, {
      purchaseToken: purchase.purchaseToken,
      purchaseId: purchase.id,
      source: "ADMIN",
      type: "refund",
      actorId: staff.id,
      detail: { reason: body.data.reason, note: body.data.note },
    });
    // Play also sends a voided notification; ending access now means no gap either way.
    await voidPurchase(db, redis, purchase.purchaseToken, now, "ADMIN", {
      reason: body.data.reason,
    });
    return c.json({ ok: true });
  });

  /** Run the reconcile with Play now (it also runs daily on the worker). */
  app.post("/payments/reconcile", async (c) => {
    try {
      const result = await reconcilePurchases(deps);
      await audit(db, {
        actorId: c.get("staff").id,
        action: "payments.reconcile",
        entity: "purchases",
        entityId: "reconcile",
        after: result,
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof BillingUnavailable)
        return c.json(
          { error: "BILLING_UNAVAILABLE", message: "Play is not configured here" },
          503,
        );
      throw error;
    }
  });

  /** Recent problems: tokens Play didn't know, failed acknowledgements and refunds. */
  app.get("/payments-problems", async (c) => {
    const events = await db.purchaseEvent.findMany({
      where: { type: { in: ["unknown_token", "acknowledge_failed", "error", "refund_failed"] } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        purchaseId: true,
        source: true,
        type: true,
        detail: true,
        createdAt: true,
        purchaseToken: true,
      },
    });
    return c.json(
      events.map(({ purchaseToken, ...e }) => ({
        ...e,
        purchaseTokenEnd: purchaseToken.slice(-8),
      })),
    );
  });
}
