import { Prisma, type Database } from "@examprep/db";
import { z } from "zod";

import { staffCredit } from "../billing/attribution.ts";
import { COUPON_CODE, normalizeCode } from "../billing/coupons.ts";
import {
  creatorMonthly,
  creatorStudents,
  creatorTotals,
  PayoutError,
  recordPayout,
  runCreatorEarnings,
} from "../billing/earnings.ts";
import { creatorLink } from "../billing/links.ts";
import {
  forgetPolicy,
  POLICY_KEY,
  policyWithDefaults,
  readPolicy,
  referralPolicy,
} from "../billing/policy.ts";
import { decrypt, masked, newInviteToken, type DataKey } from "../billing/secrets.ts";
import type { Redis } from "../redis.ts";
import { audit } from "./audit.ts";
import type { AdminApp } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const uuid = z.uuid();
const IST_OFFSET_MS = 5.5 * 3_600_000;
const INVITE_DAYS = 7;

/** IST calendar month "YYYY-MM" → [start, end) instants. */
export function monthRange(month: string): [Date, Date] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  return [start, end];
}
const thisMonth = () => new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 7);
const readMonth = (value: string | undefined) =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? "") ? value! : thisMonth();

const code = z
  .string()
  .transform(normalizeCode)
  .pipe(z.string().regex(COUPON_CODE, "3–24 letters, digits or hyphens"));
const rupeesPaise = z.number().int().min(0).max(1_000_000);
const links = z
  .array(
    z
      .object({
        kind: z.enum(["youtube", "instagram", "facebook", "telegram", "whatsapp", "website"]),
        url: z.url().max(300),
      })
      .strict(),
  )
  .max(8);

const creatorFields = {
  name: z.string().trim().min(2).max(80),
  code,
  channelUrl: z.url().max(300).nullable(),
  links: links.nullable(),
  isListed: z.boolean(),
  offerId: uuid.nullable(),
  signupRatePaise: rupeesPaise,
  proRatePaise: rupeesPaise,
  notes: z.string().trim().max(2000).nullable(),
  email: z.email().max(200).nullable(),
  phone: z
    .string()
    .regex(/^\+91[6-9]\d{9}$/, "+91 and a 10-digit mobile number")
    .nullable(),
};
const creatorCreate = z
  .object({
    ...creatorFields,
    channelUrl: creatorFields.channelUrl.default(null),
    links: creatorFields.links.default(null),
    isListed: z.boolean().default(true),
    offerId: creatorFields.offerId.default(null),
    notes: creatorFields.notes.default(null),
    email: creatorFields.email.default(null),
    phone: creatorFields.phone.default(null),
  })
  .strict();
const creatorPatch = z
  .object({ ...creatorFields, status: z.enum(["ACTIVE", "PAUSED", "ENDED"]) })
  .partial()
  .strict();

/** What staff see of a creator: everything but the encrypted values. */
function view(
  creator: Prisma.CreatorGetPayload<{
    include: {
      offer: { select: { id: true; labelEn: true; pricePaise: true; playOfferId: true } };
    };
  }>,
  linkBase: string,
) {
  const { inviteTokenHash: _hash, panEnc: _pan, ...rest } = creator;
  return {
    ...rest,
    pan: masked(creator.panLast4),
    link: creatorLink(linkBase, creator.code),
    inviteOpen: Boolean(
      creator.inviteTokenHash && creator.inviteExpiresAt && creator.inviteExpiresAt > new Date(),
    ),
  };
}

/** Creator codes and offer codes share one box in the app, so a code can be only one of them. */
async function codeTaken(db: Database, value: string, exceptCreatorId?: string) {
  const [coupon, creator] = await Promise.all([
    db.coupon.count({ where: { code: value } }),
    db.creator.count({
      where: { code: value, ...(exceptCreatorId ? { NOT: { id: exceptCreatorId } } : {}) },
    }),
  ]);
  return coupon + creator > 0;
}

export function registerCreators(
  app: AdminApp,
  deps: {
    db: Database;
    redis: Redis;
    key: DataKey;
    creatorUrl: string | null;
    linkBase: string;
  },
) {
  const { db, redis } = deps;
  const inviteUrl = (token: string) =>
    deps.creatorUrl ? `${deps.creatorUrl.replace(/\/+$/, "")}/join/${token}` : `/join/${token}`;
  const include = {
    offer: { select: { id: true, labelEn: true, pricePaise: true, playOfferId: true } },
  } as const;
  const forgetListed = () => redis.del("creators:listed").catch(() => undefined);

  // ---- List and create ---------------------------------------------------------------------
  /** Every creator with their numbers (all time, and new this month). */
  app.get("/creators", async (c) => {
    const month = readMonth(c.req.query("month"));
    const [creators, totals, pendingBanks] = await Promise.all([
      db.creator.findMany({ orderBy: { createdAt: "asc" }, include }),
      creatorTotals(db, null, monthRange(month)),
      db.creatorBankAccount.groupBy({
        by: ["creatorId"],
        where: { status: "PENDING" },
        _count: true,
      }),
    ]);
    const pending = new Map(pendingBanks.map((b) => [b.creatorId, b._count]));
    return c.json({
      month,
      creators: creators.map((creator) => ({
        ...view(creator, deps.linkBase),
        totals: totals.get(creator.id),
        pendingBankChanges: pending.get(creator.id) ?? 0,
      })),
    });
  });

  /** A new creator: profile, code and rates. Answers with the one-time onboarding link. */
  app.post("/creators", async (c) => {
    const body = await readBody(c, creatorCreate);
    if (!body.ok) return body.response;
    if (await codeTaken(db, body.data.code))
      return c.json({ error: "DUPLICATE", message: "that code is already used" }, 409);
    const staff = c.get("staff");
    const invite = newInviteToken();
    try {
      const creator = await db.$transaction(async (tx) => {
        const { links: newLinks, ...rest } = body.data;
        const created = await tx.creator.create({
          data: {
            ...rest,
            links: newLinks ?? Prisma.DbNull,
            status: "INVITED",
            inviteTokenHash: invite.hash,
            inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
          },
          include,
        });
        await audit(tx, {
          actorId: staff.id,
          action: "creator.create",
          entity: "creator",
          entityId: created.id,
          after: view(created, deps.linkBase),
        });
        return created;
      });
      await forgetListed();
      return c.json(
        { creator: view(creator, deps.linkBase), inviteUrl: inviteUrl(invite.token) },
        201,
      );
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "that code is already used" }, 409);
      throw error;
    }
  });

  // ---- One creator ---------------------------------------------------------------------------
  app.get("/creators/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const creator = await db.creator.findUnique({ where: { id: id.data }, include });
    if (!creator) return c.json({ error: "NOT_FOUND" }, 404);
    const month = readMonth(c.req.query("month"));
    const [totals, monthly, banks, user] = await Promise.all([
      creatorTotals(db, [creator.id], monthRange(month)),
      creatorMonthly(db, creator.id, 6),
      db.creatorBankAccount.findMany({
        where: { creatorId: creator.id },
        orderBy: { requestedAt: "desc" },
        omit: { accountNumberEnc: true },
      }),
      creator.userId
        ? db.user.findUnique({
            where: { id: creator.userId },
            select: { email: true, kind: true, banned: true },
          })
        : null,
    ]);
    return c.json({
      creator: view(creator, deps.linkBase),
      month,
      totals: totals.get(creator.id),
      monthly,
      bankAccounts: banks.map((b) => ({ ...b, account: masked(b.accountLast4) })),
      account: user,
    });
  });

  app.patch("/creators/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, creatorPatch);
    if (!body.ok) return body.response;
    const before = await db.creator.findUnique({ where: { id: id.data }, include });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    if (
      body.data.code &&
      body.data.code !== before.code &&
      (await codeTaken(db, body.data.code, before.id))
    )
      return c.json({ error: "DUPLICATE", message: "that code is already used" }, 409);
    if (body.data.status && before.status === "INVITED")
      return c.json(
        { error: "VALIDATION", message: "the creator must finish onboarding first" },
        400,
      );
    const staff = c.get("staff");
    try {
      const updated = await db.$transaction(async (tx) => {
        const { links: newLinks, ...rest } = body.data;
        const row = await tx.creator.update({
          where: { id: id.data },
          data: {
            ...rest,
            ...(newLinks !== undefined ? { links: newLinks ?? Prisma.DbNull } : {}),
          },
          include,
        });
        await audit(tx, {
          actorId: staff.id,
          action: "creator.update",
          entity: "creator",
          entityId: id.data,
          before: view(before, deps.linkBase),
          after: view(row, deps.linkBase),
        });
        return row;
      });
      await forgetListed();
      return c.json(view(updated, deps.linkBase));
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "that code is already used" }, 409);
      throw error;
    }
  });

  /** A fresh onboarding link (the old one stops working). Only before onboarding is done. */
  app.post("/creators/:id/invite", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const creator = await db.creator.findUnique({
      where: { id: id.data },
      select: { status: true },
    });
    if (!creator) return c.json({ error: "NOT_FOUND" }, 404);
    if (creator.status !== "INVITED")
      return c.json({ error: "VALIDATION", message: "this creator has finished onboarding" }, 400);
    const invite = newInviteToken();
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      await tx.creator.update({
        where: { id: id.data },
        data: {
          inviteTokenHash: invite.hash,
          inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
        },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "creator.invite",
        entity: "creator",
        entityId: id.data,
      });
    });
    return c.json({ inviteUrl: inviteUrl(invite.token) });
  });

  app.get("/creators/:id/students", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const filter = z.enum(["all", "pro", "basic"]).catch("all").parse(c.req.query("filter"));
    return c.json(await creatorStudents(db, id.data, { limit: 50, offset: page * 50, filter }));
  });

  app.get("/creators/:id/earnings", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const status = z
      .enum(["PENDING", "PAYABLE", "SETTLED", "REVERSED"])
      .optional()
      .catch(undefined)
      .parse(c.req.query("status"));
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const where = { creatorId: id.data, ...(status ? { status } : {}) };
    const [total, rows] = await Promise.all([
      db.creatorEarning.count({ where }),
      db.creatorEarning.findMany({
        where,
        orderBy: { eventAt: "desc" },
        skip: page * 50,
        take: 50,
        include: { user: { select: { name: true, phoneNumber: true } } },
      }),
    ]);
    return c.json({ total, earnings: rows });
  });

  app.get("/creators/:id/payouts", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json(
      await db.creatorPayout.findMany({
        where: { creatorId: id.data },
        orderBy: { paidOn: "desc" },
        take: 200,
      }),
    );
  });

  /**
   * Full bank details, to make the transfer. Every look is written to the audit log.
   */
  app.get("/creators/:id/payee", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const account = await db.creatorBankAccount.findFirst({
      where: { creatorId: id.data, status: "ACTIVE" },
      orderBy: { requestedAt: "desc" },
    });
    if (!account) return c.json({ error: "NOT_FOUND", message: "no approved bank account" }, 404);
    const staff = c.get("staff");
    await audit(db, {
      actorId: staff.id,
      action: "creator.payee.view",
      entity: "creator",
      entityId: id.data,
      after: { bankAccountId: account.id },
    });
    return c.json({
      holderName: account.holderName,
      accountNumber: account.accountNumberEnc ? decrypt(deps.key, account.accountNumberEnc) : null,
      ifsc: account.ifsc,
      bankName: account.bankName,
      upiId: account.upiId,
    });
  });

  /** After paying (outside the app): records the payout for everything payable now. */
  app.post("/creators/:id/payouts", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({
          method: z.enum(["BANK", "UPI", "OTHER"]),
          reference: z.string().trim().min(4).max(60),
          paidOn: z.iso.date(),
          note: z.string().trim().max(500).nullable().default(null),
          ignoreMinimum: z.boolean().default(false),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    try {
      const payout = await recordPayout(
        db,
        {
          creatorId: id.data,
          staffId: staff.id,
          method: body.data.method,
          reference: body.data.reference,
          paidOn: new Date(`${body.data.paidOn}T12:00:00+05:30`),
          note: body.data.note,
          ignoreMinimum: body.data.ignoreMinimum,
        },
        await readPolicy(db, redis),
      );
      await audit(db, {
        actorId: staff.id,
        action: "creator.payout",
        entity: "creator",
        entityId: id.data,
        after: payout,
      });
      return c.json(payout, 201);
    } catch (error) {
      if (error instanceof PayoutError) {
        const message = {
          NOTHING_TO_PAY: "nothing is payable right now",
          BELOW_MINIMUM: "below the minimum payout (tick 'pay anyway' to pay it now)",
          NO_PAYEE: "the creator has no approved bank account or UPI id",
        }[error.code];
        return c.json({ error: error.code, message }, 409);
      }
      throw error;
    }
  });

  /** A bank change the creator asked for: approve (it becomes where they are paid) or reject. */
  app.post("/creators/:id/bank-accounts/:bankId/review", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const bankId = uuid.safeParse(c.req.param("bankId"));
    if (!id.success || !bankId.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({ approve: z.boolean(), note: z.string().trim().max(300).nullable().default(null) })
        .strict(),
    );
    if (!body.ok) return body.response;
    const account = await db.creatorBankAccount.findFirst({
      where: { id: bankId.data, creatorId: id.data, status: "PENDING" },
    });
    if (!account) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const now = new Date();
    await db.$transaction(async (tx) => {
      if (body.data.approve)
        await tx.creatorBankAccount.updateMany({
          where: { creatorId: id.data, status: "ACTIVE" },
          data: { status: "REPLACED" },
        });
      await tx.creatorBankAccount.update({
        where: { id: account.id },
        data: {
          status: body.data.approve ? "ACTIVE" : "REJECTED",
          reviewedAt: now,
          reviewedById: staff.id,
          reviewNote: body.data.note,
        },
      });
      await audit(tx, {
        actorId: staff.id,
        action: body.data.approve ? "creator.bank.approve" : "creator.bank.reject",
        entity: "creator",
        entityId: id.data,
        after: { bankAccountId: account.id, note: body.data.note },
      });
    });
    return c.json({ ok: true });
  });

  /** Runs the earnings job now (it also runs every 15 minutes). */
  app.post("/creators/earnings/run", async (c) => c.json(await runCreatorEarnings(deps)));

  // ---- A student's source --------------------------------------------------------------------
  app.get("/students/:id/attribution", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const [attribution, touches] = await Promise.all([
      db.userAttribution.findUnique({
        where: { userId: id.data },
        include: { creator: { select: { id: true, name: true, code: true } } },
      }),
      db.attributionTouch.findMany({
        where: { userId: id.data },
        orderBy: { createdAt: "asc" },
        take: 100,
        include: { creator: { select: { id: true, name: true } } },
      }),
    ]);
    return c.json({ attribution, touches });
  });

  /** Staff credit a student to a creator (support: "I joined from X's video"), or remove it. */
  app.put("/students/:id/creator", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z.object({ creatorId: uuid.nullable(), note: z.string().trim().min(3).max(300) }).strict(),
    );
    if (!body.ok) return body.response;
    const user = await db.user.count({ where: { id: id.data, kind: "STUDENT" } });
    if (!user) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const policy = await readPolicy(db, redis);
    const result = await db.$transaction(async (tx) => {
      const before = await tx.userAttribution.findUnique({ where: { userId: id.data } });
      const outcome = await staffCredit(
        tx,
        {
          userId: id.data,
          creatorId: body.data.creatorId,
          staffId: staff.id,
          note: body.data.note,
        },
        policy,
      );
      await audit(tx, {
        actorId: staff.id,
        action: "student.creator.set",
        entity: "user",
        entityId: id.data,
        before: { creatorId: before?.creatorId ?? null, method: before?.method ?? null },
        after: { creatorId: body.data.creatorId, note: body.data.note },
      });
      return outcome;
    });
    if (result === "SELF")
      return c.json({ error: "VALIDATION", message: "that is the creator's own account" }, 400);
    return c.json({ ok: true });
  });

  // ---- Where students come from ---------------------------------------------------------------
  /**
   * Signups in a period by source: the creator credit (and how), what they said in "Where did
   * you hear about us?", and the install's UTM tags; with how many of them bought Pro.
   */
  app.get("/attribution/sources", async (c) => {
    const from = z.iso.date().catch("").parse(c.req.query("from"));
    const to = z.iso.date().catch("").parse(c.req.query("to"));
    const end = to ? new Date(`${to}T00:00:00+05:30`) : new Date();
    if (to) end.setTime(end.getTime() + 86_400_000);
    const start = from
      ? new Date(`${from}T00:00:00+05:30`)
      : new Date(end.getTime() - 30 * 86_400_000);
    const base = Prisma.sql`
      FROM users u
      LEFT JOIN user_attributions ua ON ua.user_id = u.id
      LEFT JOIN creators cr ON cr.id = ua.creator_id
      LEFT JOIN LATERAL (
        SELECT 1 AS paid FROM purchases p JOIN plans pl ON pl.id = p.plan_id AND pl.tier = 'PRO'
        WHERE p.user_id = u.id AND p.state IN ('ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED', 'EXPIRED')
        LIMIT 1
      ) pro ON true
      WHERE u.kind = 'STUDENT' AND u.is_anonymous = false AND u.deleted_at IS NULL
        AND u.created_at >= ${start} AND u.created_at < ${end}`;
    type Row = { key: string | null; label: string | null; signups: bigint; pro: bigint };
    const group = (key: Prisma.Sql, label: Prisma.Sql) =>
      db.$queryRaw<Row[]>`
        SELECT ${key} AS key, ${label} AS label, count(*) AS signups, count(pro.paid) AS pro
        ${base} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50`;
    const [byCredit, byCreator, byHeardFrom, byCampaign, guests] = await Promise.all([
      group(Prisma.sql`coalesce(ua.method::text, 'NONE')`, Prisma.sql`NULL::text`),
      group(Prisma.sql`cr.id::text`, Prisma.sql`cr.name`),
      group(Prisma.sql`coalesce(ua.heard_from::text, 'NOT_ASKED')`, Prisma.sql`NULL::text`),
      group(
        Prisma.sql`coalesce(ua.utm_source, 'none') || ' / ' || coalesce(ua.utm_campaign, '-')`,
        Prisma.sql`NULL::text`,
      ),
      db.user.count({
        where: { kind: "STUDENT", isAnonymous: true, createdAt: { gte: start, lt: end } },
      }),
    ]);
    const num = (rows: Row[]) =>
      rows.map((r) => ({
        key: r.key,
        label: r.label,
        signups: Number(r.signups),
        pro: Number(r.pro),
      }));
    return c.json({
      from: start,
      to: end,
      // Installs that opened the app but never signed up (still guests).
      guests,
      byCredit: num(byCredit),
      byCreator: num(byCreator).filter((r) => r.key),
      byHeardFrom: num(byHeardFrom),
      byCampaign: num(byCampaign),
    });
  });

  // ---- Rules ---------------------------------------------------------------------------------
  app.get("/referral-policy", async (c) => {
    const row = await db.appConfig.findUnique({ where: { key: POLICY_KEY } });
    return c.json(policyWithDefaults(row?.value));
  });

  app.put("/referral-policy", async (c) => {
    const body = await readBody(c, referralPolicy);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: POLICY_KEY } });
      const value = body.data as Prisma.InputJsonValue;
      await tx.appConfig.upsert({
        where: { key: POLICY_KEY },
        create: {
          key: POLICY_KEY,
          value,
          description: "Discount combining and creator credit rules",
          updatedById: staff.id,
        },
        update: { value, version: { increment: 1 }, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "referral-policy.update",
        entity: "app_config",
        entityId: POLICY_KEY,
        before: before?.value,
        after: body.data,
      });
    });
    await forgetPolicy(redis);
    return c.json(body.data);
  });
}
