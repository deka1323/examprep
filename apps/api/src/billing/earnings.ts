import { Prisma, type Database } from "@examprep/db";

import type { Redis } from "../redis.ts";
import { readPolicy, type ReferralPolicy } from "./policy.ts";

/**
 * What creators earn. A scheduled job (every 15 minutes) turns attribution and purchases into
 * earnings lines, so the rules apply the same way however a student was credited, and in any
 * order:
 *   SIGNUP  a real account (not a guest, with a mobile number) credited to the creator around
 *           the time it signed up, that used the app within the qualifying days. Payable at once.
 *   PRO     the student's first Pro purchase made after the credit (any time, for staff credit).
 *           Payable after the hold, unless refunded first.
 *   ADJUSTMENT  minus the Pro amount when a purchase already paid out is refunded later.
 * Each line keeps the creator's rate on the day it was made. Weaker kinds of credit pay only
 * what the rules say (self-reported: Pro by default; click match: nothing by default).
 */

const DAY_MS = 86_400_000;
/** Click records are kept this long, then deleted. */
const CLICK_RETENTION_DAYS = 7;

type Method = "LINK" | "CODE" | "ADMIN" | "SELF_REPORT" | "CLICK_MATCH";
const METHODS: Method[] = ["LINK", "CODE", "ADMIN", "SELF_REPORT", "CLICK_MATCH"];

function payingMethods(policy: ReferralPolicy, kind: "signup" | "pro") {
  return METHODS.filter(
    (m) => (m !== "SELF_REPORT" && m !== "CLICK_MATCH") || policy.creators.pay[m][kind],
  );
}

export async function runCreatorEarnings(
  deps: { db: Database; redis: Redis },
  now = new Date(),
  policyOverride?: ReferralPolicy,
) {
  const { db } = deps;
  const policy = policyOverride ?? (await readPolicy(db, deps.redis));
  const signupMethods = Prisma.join(payingMethods(policy, "signup"));
  const proMethods = Prisma.join(payingMethods(policy, "pro"));
  const qualifyDays = policy.creators.signupQualifyDays;
  const holdMs = policy.creators.proHoldDays * DAY_MS;

  // 1. Qualified signups.
  const signups = await db.$queryRaw<
    Array<{ user_id: string; creator_id: string; method: Method; rate: number }>
  >`
    SELECT ua.user_id, ua.creator_id, ua.method::text AS method, c.signup_rate_paise AS rate
    FROM user_attributions ua
    JOIN creators c ON c.id = ua.creator_id AND c.status = 'ACTIVE' AND c.signup_rate_paise > 0
    JOIN users u ON u.id = ua.user_id
    WHERE ua.method::text IN (${signupMethods})
      AND u.kind = 'STUDENT' AND u.deleted_at IS NULL AND u.is_anonymous = false
      AND u.phone_number IS NOT NULL
      AND (c.user_id IS NULL OR c.user_id <> u.id)
      -- A signup the creator brought: credited before (or right around) the account was made.
      AND ua.credited_at <= u.created_at + interval '1 day'
      AND EXISTS (
        SELECT 1 FROM attempts a
        WHERE a.user_id = u.id AND a.started_at <= u.created_at + make_interval(days => ${qualifyDays})
      )
      AND NOT EXISTS (
        SELECT 1 FROM creator_earnings e WHERE e.key = 'signup:' || ua.creator_id || ':' || ua.user_id
      )
    LIMIT 5000`;
  const createdSignups = signups.length
    ? (
        await db.creatorEarning.createMany({
          data: signups.map((s) => ({
            key: `signup:${s.creator_id}:${s.user_id}`,
            kind: "SIGNUP" as const,
            creatorId: s.creator_id,
            userId: s.user_id,
            method: s.method,
            amountPaise: s.rate,
            status: "PAYABLE" as const,
            eventAt: now,
            payableAt: now,
          })),
          skipDuplicates: true,
        })
      ).count
    : 0;

  // 2. First Pro purchase after the credit.
  const pros = await db.$queryRaw<
    Array<{
      purchase_id: string;
      user_id: string;
      creator_id: string;
      method: Method;
      rate: number;
      bought_at: Date;
    }>
  >`
    SELECT DISTINCT ON (p.user_id, ua.creator_id)
      p.id AS purchase_id, p.user_id, ua.creator_id, ua.method::text AS method,
      c.pro_rate_paise AS rate, p.created_at AS bought_at
    FROM purchases p
    JOIN plans pl ON pl.id = p.plan_id AND pl.tier = 'PRO'
    JOIN user_attributions ua ON ua.user_id = p.user_id AND ua.creator_id IS NOT NULL
    JOIN creators c ON c.id = ua.creator_id AND c.status = 'ACTIVE' AND c.pro_rate_paise > 0
    WHERE p.state IN ('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED', 'EXPIRED')
      AND ua.method::text IN (${proMethods})
      AND (c.user_id IS NULL OR c.user_id <> p.user_id)
      AND (ua.method = 'ADMIN' OR p.created_at >= ua.credited_at - interval '1 hour')
      AND NOT EXISTS (
        SELECT 1 FROM creator_earnings e WHERE e.key = 'pro:' || ua.creator_id || ':' || p.user_id
      )
    ORDER BY p.user_id, ua.creator_id, p.created_at ASC
    LIMIT 5000`;
  const createdPros = pros.length
    ? (
        await db.creatorEarning.createMany({
          data: pros.map((p) => {
            const payableAt = new Date(p.bought_at.getTime() + holdMs);
            return {
              key: `pro:${p.creator_id}:${p.user_id}`,
              kind: "PRO" as const,
              creatorId: p.creator_id,
              userId: p.user_id,
              purchaseId: p.purchase_id,
              method: p.method,
              amountPaise: p.rate,
              status: payableAt <= now ? ("PAYABLE" as const) : ("PENDING" as const),
              eventAt: p.bought_at,
              payableAt,
            };
          }),
          skipDuplicates: true,
        })
      ).count
    : 0;

  // 3. Refunds: unpaid Pro lines end; paid ones are taken back from the next payout.
  const reversed = await db.$executeRaw`
    UPDATE creator_earnings e SET status = 'REVERSED', reversed_at = ${now}, reason = 'purchase refunded'
    FROM purchases p
    WHERE e.purchase_id = p.id AND e.kind = 'PRO' AND e.status IN ('PENDING', 'PAYABLE')
      AND p.state IN ('REFUNDED', 'REVOKED')`;
  const refundedPaid = await db.creatorEarning.findMany({
    where: {
      kind: "PRO",
      status: "SETTLED",
      purchase: { state: { in: ["REFUNDED", "REVOKED"] } },
    },
    select: { creatorId: true, userId: true, purchaseId: true, method: true, amountPaise: true },
    take: 5000,
  });
  const clawedBack = refundedPaid.length
    ? (
        await db.creatorEarning.createMany({
          data: refundedPaid.map((e) => ({
            key: `refund:${e.purchaseId}`,
            kind: "ADJUSTMENT" as const,
            creatorId: e.creatorId,
            userId: e.userId,
            purchaseId: e.purchaseId,
            method: e.method,
            amountPaise: -e.amountPaise,
            status: "PAYABLE" as const,
            eventAt: now,
            payableAt: now,
            reason: "paid Pro purchase was refunded",
          })),
          skipDuplicates: true,
        })
      ).count
    : 0;

  // 4. Holds that are over.
  const released = await db.creatorEarning.updateMany({
    where: { status: "PENDING", payableAt: { lte: now } },
    data: { status: "PAYABLE" },
  });

  // 5. Old link taps (only hashes, and only kept for matching installs).
  const pruned = await db.linkClick.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - CLICK_RETENTION_DAYS * DAY_MS) } },
  });

  return {
    signups: createdSignups,
    pros: createdPros,
    reversed,
    clawedBack,
    released: released.count,
    prunedClicks: pruned.count,
  };
}

export class PayoutError extends Error {
  constructor(readonly code: "NOTHING_TO_PAY" | "BELOW_MINIMUM" | "NO_PAYEE") {
    super(code);
  }
}

/**
 * Records a payment to a creator covering everything payable now (adjustments included). Staff
 * pay outside the app (bank transfer or UPI), then record it here with the reference.
 */
export async function recordPayout(
  db: Database,
  input: {
    creatorId: string;
    staffId: string;
    method: "BANK" | "UPI" | "OTHER";
    reference: string;
    paidOn: Date;
    note: string | null;
    /** Pay even when below the minimum payout. */
    ignoreMinimum?: boolean;
  },
  policy: ReferralPolicy,
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${input.creatorId}`}))`;
    const lines = await tx.creatorEarning.findMany({
      where: { creatorId: input.creatorId, status: "PAYABLE" },
      select: { id: true, amountPaise: true, userId: true, kind: true },
    });
    const amount = lines.reduce((sum, l) => sum + l.amountPaise, 0);
    if (!lines.length || amount <= 0) throw new PayoutError("NOTHING_TO_PAY");
    if (!input.ignoreMinimum && amount < policy.creators.minPayoutPaise)
      throw new PayoutError("BELOW_MINIMUM");
    const account = await tx.creatorBankAccount.findFirst({
      where: { creatorId: input.creatorId, status: "ACTIVE" },
      orderBy: { requestedAt: "desc" },
    });
    if (!account && input.method !== "OTHER") throw new PayoutError("NO_PAYEE");
    const payee = !account
      ? "other"
      : input.method === "UPI" && account.upiId
        ? account.upiId
        : `${account.bankName ?? account.ifsc ?? "Bank"} ••••${account.accountLast4 ?? "????"}`;
    const students = new Set(
      lines.filter((l) => l.kind !== "ADJUSTMENT" && l.userId).map((l) => l.userId),
    );
    const payout = await tx.creatorPayout.create({
      data: {
        creatorId: input.creatorId,
        amountPaise: amount,
        studentsCount: students.size,
        method: input.method,
        reference: input.reference,
        paidOn: input.paidOn,
        payee,
        note: input.note,
        recordedById: input.staffId,
      },
    });
    await tx.creatorEarning.updateMany({
      where: { id: { in: lines.map((l) => l.id) }, status: "PAYABLE" },
      data: { status: "SETTLED", payoutId: payout.id },
    });
    return payout;
  });
}

export interface CreatorTotals {
  /** Students credited (all kinds of credit). */
  students: number;
  /** Credited by link, code or staff. */
  confirmed: number;
  selfReported: number;
  clickMatched: number;
  /** Credited students who have Pro (paid). */
  pro: number;
  /** Credited this period (when a period is given). */
  newStudents: number;
  newPro: number;
  qualifiedSignups: number;
  proEarnings: number;
  /** Students whose earnings have all been paid. */
  settledStudents: number;
  pendingPaise: number;
  payablePaise: number;
  settledPaise: number;
  reversedPaise: number;
}

const zero = (): CreatorTotals => ({
  students: 0,
  confirmed: 0,
  selfReported: 0,
  clickMatched: 0,
  pro: 0,
  newStudents: 0,
  newPro: 0,
  qualifiedSignups: 0,
  proEarnings: 0,
  settledStudents: 0,
  pendingPaise: 0,
  payablePaise: 0,
  settledPaise: 0,
  reversedPaise: 0,
});

/** Totals for creators (all of them, or the ones given), optionally with a period's new numbers. */
export async function creatorTotals(
  db: Database,
  creatorIds: string[] | null,
  period?: [Date, Date],
): Promise<Map<string, CreatorTotals>> {
  const filter = creatorIds ? Prisma.sql`AND c.id IN (${Prisma.join(creatorIds)})` : Prisma.empty;
  const [from, to] = period ?? [new Date(0), new Date(0)];
  const students = await db.$queryRaw<
    Array<{
      creator_id: string;
      students: bigint;
      confirmed: bigint;
      self_reported: bigint;
      click_matched: bigint;
      pro: bigint;
      new_students: bigint;
      new_pro: bigint;
    }>
  >`
    SELECT c.id AS creator_id,
      count(ua.user_id) AS students,
      count(ua.user_id) FILTER (WHERE ua.method IN ('LINK', 'CODE', 'ADMIN')) AS confirmed,
      count(ua.user_id) FILTER (WHERE ua.method = 'SELF_REPORT') AS self_reported,
      count(ua.user_id) FILTER (WHERE ua.method = 'CLICK_MATCH') AS click_matched,
      count(ua.user_id) FILTER (WHERE pro.user_id IS NOT NULL) AS pro,
      count(ua.user_id) FILTER (WHERE ua.credited_at >= ${from} AND ua.credited_at < ${to}) AS new_students,
      count(ua.user_id) FILTER (WHERE pro.first_at >= ${from} AND pro.first_at < ${to}) AS new_pro
    FROM creators c
    LEFT JOIN user_attributions ua ON ua.creator_id = c.id
    LEFT JOIN LATERAL (
      SELECT p.user_id, min(p.created_at) AS first_at FROM purchases p
      JOIN plans pl ON pl.id = p.plan_id AND pl.tier = 'PRO'
      WHERE p.user_id = ua.user_id AND p.state IN ('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED', 'EXPIRED')
      GROUP BY p.user_id
    ) pro ON true
    WHERE true ${filter}
    GROUP BY c.id`;
  const money = await db.$queryRaw<
    Array<{
      creator_id: string;
      pending: bigint | null;
      payable: bigint | null;
      settled: bigint | null;
      reversed: bigint | null;
      signups: bigint;
      pros: bigint;
      settled_students: bigint;
    }>
  >`
    SELECT c.id AS creator_id,
      sum(e.amount_paise) FILTER (WHERE e.status = 'PENDING') AS pending,
      sum(e.amount_paise) FILTER (WHERE e.status = 'PAYABLE') AS payable,
      sum(e.amount_paise) FILTER (WHERE e.status = 'SETTLED') AS settled,
      sum(e.amount_paise) FILTER (WHERE e.status = 'REVERSED') AS reversed,
      count(e.id) FILTER (WHERE e.kind = 'SIGNUP' AND e.status <> 'REVERSED') AS signups,
      count(e.id) FILTER (WHERE e.kind = 'PRO' AND e.status <> 'REVERSED') AS pros,
      count(DISTINCT e.user_id) FILTER (
        WHERE e.kind <> 'ADJUSTMENT' AND e.status = 'SETTLED'
          AND NOT EXISTS (
            SELECT 1 FROM creator_earnings o
            WHERE o.creator_id = e.creator_id AND o.user_id = e.user_id AND o.kind <> 'ADJUSTMENT'
              AND o.status IN ('PENDING', 'PAYABLE')
          )
      ) AS settled_students
    FROM creators c
    LEFT JOIN creator_earnings e ON e.creator_id = c.id
    WHERE true ${filter}
    GROUP BY c.id`;
  const out = new Map<string, CreatorTotals>();
  for (const s of students) {
    out.set(s.creator_id, {
      ...zero(),
      students: Number(s.students),
      confirmed: Number(s.confirmed),
      selfReported: Number(s.self_reported),
      clickMatched: Number(s.click_matched),
      pro: Number(s.pro),
      newStudents: Number(s.new_students),
      newPro: Number(s.new_pro),
    });
  }
  for (const m of money) {
    const t = out.get(m.creator_id) ?? zero();
    out.set(m.creator_id, {
      ...t,
      pendingPaise: Number(m.pending ?? 0),
      payablePaise: Number(m.payable ?? 0),
      settledPaise: Number(m.settled ?? 0),
      reversedPaise: Number(m.reversed ?? 0),
      qualifiedSignups: Number(m.signups),
      proEarnings: Number(m.pros),
      settledStudents: Number(m.settled_students),
    });
  }
  return out;
}

/**
 * The students credited to one creator, newest first, with their plan and what was earned from
 * them. The admin panel shows them in full; the creator portal masks them.
 */
export async function creatorStudents(
  db: Database,
  creatorId: string,
  opts: { limit: number; offset: number; filter?: "all" | "pro" | "basic" },
) {
  const filter =
    opts.filter === "pro"
      ? Prisma.sql`AND pro.first_at IS NOT NULL`
      : opts.filter === "basic"
        ? Prisma.sql`AND pro.first_at IS NULL`
        : Prisma.empty;
  const rows = await db.$queryRaw<
    Array<{
      user_id: string;
      name: string;
      phone_number: string | null;
      is_anonymous: boolean;
      deleted_at: Date | null;
      joined_at: Date;
      credited_at: Date | null;
      method: string | null;
      district: string | null;
      pro_at: Date | null;
      signup_status: string | null;
      signup_paise: number | null;
      pro_status: string | null;
      pro_paise: number | null;
      total: bigint;
    }>
  >`
    SELECT u.id AS user_id, u.name, u.phone_number, u.is_anonymous, u.deleted_at,
      u.created_at AS joined_at, ua.credited_at, ua.method::text AS method,
      l.name_en AS district, pro.first_at AS pro_at,
      se.status::text AS signup_status, se.amount_paise AS signup_paise,
      pe.status::text AS pro_status, pe.amount_paise AS pro_paise,
      count(*) OVER () AS total
    FROM user_attributions ua
    JOIN users u ON u.id = ua.user_id
    LEFT JOIN student_profiles sp ON sp.user_id = u.id
    LEFT JOIN locations l ON l.id = sp.district_id
    LEFT JOIN LATERAL (
      SELECT min(p.created_at) AS first_at FROM purchases p
      JOIN plans pl ON pl.id = p.plan_id AND pl.tier = 'PRO'
      WHERE p.user_id = u.id AND p.state IN ('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED', 'EXPIRED')
    ) pro ON true
    LEFT JOIN creator_earnings se ON se.key = 'signup:' || ua.creator_id || ':' || u.id
    LEFT JOIN creator_earnings pe ON pe.key = 'pro:' || ua.creator_id || ':' || u.id
    WHERE ua.creator_id = ${creatorId}::uuid ${filter}
    ORDER BY ua.credited_at DESC NULLS LAST
    LIMIT ${opts.limit} OFFSET ${opts.offset}`;
  return {
    total: Number(rows[0]?.total ?? 0),
    students: rows.map((r) => ({
      userId: r.user_id,
      name: r.deleted_at ? "Deleted account" : r.name,
      phone: r.deleted_at ? null : r.phone_number,
      guest: r.is_anonymous,
      joinedAt: r.joined_at,
      creditedAt: r.credited_at,
      method: r.method,
      district: r.district,
      plan: r.pro_at ? ("PRO" as const) : ("BASIC" as const),
      proAt: r.pro_at,
      signup: r.signup_status ? { status: r.signup_status, amountPaise: r.signup_paise! } : null,
      pro: r.pro_status ? { status: r.pro_status, amountPaise: r.pro_paise! } : null,
    })),
  };
}

/** New students and Pro purchases per month (IST), for a creator's chart. */
export async function creatorMonthly(db: Database, creatorId: string, months = 6) {
  const rows = await db.$queryRaw<Array<{ month: string; students: bigint; pro: bigint }>>`
    WITH m AS (
      SELECT to_char(date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata') - make_interval(months => g)), 'YYYY-MM') AS month
      FROM generate_series(0, ${months - 1}) g
    )
    SELECT m.month,
      (SELECT count(*) FROM user_attributions ua WHERE ua.creator_id = ${creatorId}::uuid
        AND to_char(ua.credited_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = m.month) AS students,
      (SELECT count(*) FROM creator_earnings e WHERE e.creator_id = ${creatorId}::uuid AND e.kind = 'PRO'
        AND e.status <> 'REVERSED'
        AND to_char(e.event_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = m.month) AS pro
    FROM m ORDER BY m.month`;
  return rows.map((r) => ({ month: r.month, students: Number(r.students), pro: Number(r.pro) }));
}
