import type { Database } from "@examprep/db";
import { CREATOR_TERMS, CREATOR_TERMS_VERSION } from "@examprep/shared/creator-terms";
import { Hono } from "hono";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import type { Auth } from "../auth.ts";
import { creatorMonthly, creatorStudents, creatorTotals } from "../billing/earnings.ts";
import { clientIp, creatorLink } from "../billing/links.ts";
import { readPolicy } from "../billing/policy.ts";
import { encrypt, hashToken, masked, type DataKey } from "../billing/secrets.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { monthRange } from "../admin/creators.ts";

type CreatorEnv = { Variables: { userId: string; email: string; creatorId: string } };

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const UPI = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
const MOBILE = /^\+91[6-9]\d{9}$/;
const IST_OFFSET_MS = 5.5 * 3_600_000;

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

/** Where to pay: a bank account, a UPI id, or both. */
const payout = z
  .object({
    holderName: z.string().trim().min(2).max(120),
    accountNumber: z
      .string()
      .transform((v) => v.replace(/\s+/g, ""))
      .pipe(z.string().regex(/^\d{9,18}$/, "9 to 18 digits"))
      .nullable(),
    ifsc: z
      .string()
      .transform((v) => v.trim().toUpperCase())
      .pipe(z.string().regex(IFSC, "11 characters, like SBIN0001234"))
      .nullable(),
    bankName: z.string().trim().max(80).nullable(),
    upiId: z.string().trim().regex(UPI, "like name@okbank").nullable(),
  })
  .strict()
  .refine((p) => (p.accountNumber && p.ifsc) || p.upiId, {
    message: "give a bank account (number and IFSC) or a UPI id",
  })
  .refine((p) => Boolean(p.accountNumber) === Boolean(p.ifsc), {
    message: "a bank account needs both the number and the IFSC",
  });

/** "Rahul Kumar Das" → "R. K. D." (what a creator sees of their students). */
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => `${w[0]!.toUpperCase()}.`)
    .join(" ") || "—";

/**
 * The creator portal's API, mounted at /creator/v1. Creators sign in with an email code
 * (Better Auth); their account is linked to their creator profile when they finish onboarding
 * through the invite link staff sent them. They see their own numbers only, and students only
 * in a masked form.
 */
export function createCreatorRouter(deps: {
  db: Database;
  auth: Auth;
  redis: Redis;
  logger: Logger;
  key: DataKey;
  linkBase: string;
}) {
  const { db, auth, redis, key } = deps;
  const app = new Hono<CreatorEnv>();

  const session = async (headers: Headers) => {
    const s = await auth.api.getSession({ headers });
    if (!s) return null;
    const user = s.user as typeof s.user & { kind?: string; banned?: boolean };
    if (user.banned || user.kind === "STAFF") return null;
    return { userId: user.id, email: user.email };
  };

  const openInvite = (token: string) =>
    db.creator.findFirst({
      where: {
        inviteTokenHash: hashToken(token),
        status: "INVITED",
        inviteExpiresAt: { gt: new Date() },
      },
      select: { id: true, name: true, code: true, email: true, phone: true, inviteExpiresAt: true },
    });

  // ---- Onboarding (before the account is linked) -------------------------------------------
  /** What the invite link opens: who it is for, and the terms to accept. */
  app.get("/invite/:token", async (c) => {
    const invite = await openInvite(c.req.param("token"));
    if (!invite) return c.json({ error: "INVITE_INVALID" }, 404);
    const policy = await readPolicy(db, redis);
    const rates = await db.creator.findUniqueOrThrow({
      where: { id: invite.id },
      select: {
        signupRatePaise: true,
        proRatePaise: true,
        offer: { select: { pricePaise: true, plan: { select: { displayPricePaise: true } } } },
      },
    });
    return c.json({
      creator: { name: invite.name, code: invite.code, email: invite.email, phone: invite.phone },
      expiresAt: invite.inviteExpiresAt,
      rates: {
        signupPaise: rates.signupRatePaise,
        proPaise: rates.proRatePaise,
        studentPricePaise: rates.offer?.pricePaise ?? null,
        regularPricePaise: rates.offer?.plan.displayPricePaise ?? null,
      },
      rules: policy.creators,
      terms: CREATOR_TERMS,
    });
  });

  /** Finishes onboarding: profile, payout details and the signed terms. Needs a signed-in email. */
  app.post("/invite/:token/accept", async (c) => {
    const who = await session(c.req.raw.headers);
    if (!who) return c.json({ error: "UNAUTHENTICATED" }, 401);
    const body = await readBody(
      c,
      z
        .object({
          legalName: z.string().trim().min(3).max(120),
          phone: z.string().regex(MOBILE, "+91 and a 10-digit mobile number"),
          address: z.string().trim().min(10).max(400),
          pan: z
            .string()
            .transform((v) => v.trim().toUpperCase())
            .pipe(z.string().regex(PAN, "like ABCDE1234F"))
            .nullable()
            .default(null),
          channelUrl: z.url().max(300).nullable().default(null),
          links: links.default([]),
          payout,
          termsVersion: z.literal(CREATOR_TERMS_VERSION),
          acceptTerms: z.literal(true),
          signature: z.string().trim().min(3).max(120),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const data = body.data;
    if (
      data.signature.toLowerCase().replace(/\s+/g, " ") !==
      data.legalName.toLowerCase().replace(/\s+/g, " ")
    )
      return c.json(
        {
          error: "VALIDATION",
          issues: [{ path: "signature", message: "type your full legal name exactly" }],
        },
        400,
      );
    const invite = await openInvite(c.req.param("token"));
    if (!invite) return c.json({ error: "INVITE_INVALID" }, 404);
    const already = await db.creator.findUnique({
      where: { userId: who.userId },
      select: { id: true },
    });
    if (already)
      return c.json(
        { error: "ALREADY_CREATOR", message: "this email already has a creator account" },
        409,
      );

    const now = new Date();
    const done = await db.$transaction(async (tx) => {
      // The invite is used once: whoever gets here first with a valid token claims it.
      const claimed = await tx.creator.updateMany({
        where: {
          id: invite.id,
          status: "INVITED",
          inviteTokenHash: hashToken(c.req.param("token")),
        },
        data: {
          status: "ACTIVE",
          inviteTokenHash: null,
          inviteExpiresAt: null,
          userId: who.userId,
          legalName: data.legalName,
          email: who.email,
          phone: data.phone,
          address: data.address,
          panEnc: data.pan ? encrypt(key, data.pan) : null,
          panLast4: data.pan ? data.pan.slice(-4) : null,
          ...(data.channelUrl ? { channelUrl: data.channelUrl } : {}),
          ...(data.links.length ? { links: data.links } : {}),
          termsVersion: data.termsVersion,
          termsAcceptedAt: now,
          termsAcceptedIp: clientIp(c),
          termsSignature: data.signature,
          onboardedAt: now,
        },
      });
      if (claimed.count === 0) return false;
      await tx.creatorBankAccount.create({
        data: {
          creatorId: invite.id,
          status: "ACTIVE",
          holderName: data.payout.holderName,
          accountNumberEnc: data.payout.accountNumber
            ? encrypt(key, data.payout.accountNumber)
            : null,
          accountLast4: data.payout.accountNumber?.slice(-4) ?? null,
          ifsc: data.payout.ifsc,
          bankName: data.payout.bankName,
          upiId: data.payout.upiId,
          reviewNote: "given at onboarding",
        },
      });
      // A portal-only account (not someone who also studies in the app) becomes a creator account.
      const user = await tx.user.findUniqueOrThrow({
        where: { id: who.userId },
        select: { kind: true, profile: { select: { userId: true } } },
      });
      if (user.kind === "STUDENT" && !user.profile)
        await tx.user.update({
          where: { id: who.userId },
          data: { kind: "CREATOR", name: data.legalName },
        });
      await tx.auditLog.create({
        data: {
          actorId: who.userId,
          actorType: "creator",
          action: "creator.onboard",
          entity: "creator",
          entityId: invite.id,
          after: { termsVersion: data.termsVersion, signature: data.signature },
        },
      });
      return true;
    });
    if (!done) return c.json({ error: "INVITE_INVALID" }, 404);
    await redis.del("creators:listed").catch(() => undefined);
    return c.json({ ok: true });
  });

  // ---- Signed-in creator ---------------------------------------------------------------------
  app.use("*", async (c, next) => {
    if (c.req.path.includes("/invite/")) return next();
    const who = await session(c.req.raw.headers);
    if (!who) return c.json({ error: "UNAUTHENTICATED" }, 401);
    const creator = await db.creator.findUnique({
      where: { userId: who.userId },
      select: { id: true, status: true },
    });
    if (!creator || creator.status === "INVITED") return c.json({ error: "NOT_A_CREATOR" }, 403);
    c.set("userId", who.userId);
    c.set("email", who.email);
    c.set("creatorId", creator.id);
    await next();
  });

  app.get("/me", async (c) => {
    const creator = await db.creator.findUniqueOrThrow({
      where: { id: c.get("creatorId") },
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        channelUrl: true,
        links: true,
        legalName: true,
        email: true,
        phone: true,
        address: true,
        panLast4: true,
        signupRatePaise: true,
        proRatePaise: true,
        termsVersion: true,
        termsAcceptedAt: true,
        onboardedAt: true,
        offer: {
          select: {
            pricePaise: true,
            labelEn: true,
            plan: { select: { displayPricePaise: true } },
          },
        },
        bankAccounts: {
          where: { status: { in: ["ACTIVE", "PENDING", "REJECTED"] } },
          orderBy: { requestedAt: "desc" },
          take: 5,
          select: {
            id: true,
            status: true,
            holderName: true,
            accountLast4: true,
            ifsc: true,
            bankName: true,
            upiId: true,
            requestedAt: true,
            reviewNote: true,
          },
        },
      },
    });
    const { panLast4, bankAccounts, offer, ...rest } = creator;
    return c.json({
      ...rest,
      pan: masked(panLast4),
      link: creatorLink(deps.linkBase, creator.code),
      price: offer
        ? { studentPaise: offer.pricePaise, regularPaise: offer.plan.displayPricePaise }
        : null,
      bankAccounts: bankAccounts.map(({ accountLast4, ...b }) => ({
        ...b,
        account: masked(accountLast4),
      })),
      termsCurrent: creator.termsVersion === CREATOR_TERMS_VERSION,
    });
  });

  app.patch("/me", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          phone: z.string().regex(MOBILE),
          address: z.string().trim().min(10).max(400),
          channelUrl: z.url().max(300).nullable(),
          links,
        })
        .partial()
        .strict(),
    );
    if (!body.ok) return body.response;
    await db.creator.update({ where: { id: c.get("creatorId") }, data: body.data });
    return c.json({ ok: true });
  });

  /** Totals, this month's new numbers, six months by month, and the rules that apply. */
  app.get("/summary", async (c) => {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(c.req.query("month") ?? "")
      ? c.req.query("month")!
      : new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const id = c.get("creatorId");
    const [totals, monthly, policy] = await Promise.all([
      creatorTotals(db, [id], monthRange(month)),
      creatorMonthly(db, id, 6),
      readPolicy(db, redis),
    ]);
    return c.json({ month, totals: totals.get(id), monthly, rules: policy.creators });
  });

  /** The students credited to the creator, masked: initials, district, dates, plan, earnings. */
  app.get("/students", async (c) => {
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const filter = z.enum(["all", "pro", "basic"]).catch("all").parse(c.req.query("filter"));
    const result = await creatorStudents(db, c.get("creatorId"), {
      limit: 50,
      offset: page * 50,
      filter,
    });
    return c.json({
      total: result.total,
      students: result.students.map((s) => ({
        initials: s.guest ? "Guest" : initials(s.name),
        district: s.district,
        joinedAt: s.creditedAt ?? s.joinedAt,
        signedUp: !s.guest,
        plan: s.plan,
        proAt: s.proAt,
        method: s.method,
        signup: s.signup,
        pro: s.pro,
      })),
    });
  });

  app.get("/earnings", async (c) => {
    const status = z
      .enum(["PENDING", "PAYABLE", "SETTLED", "REVERSED"])
      .optional()
      .catch(undefined)
      .parse(c.req.query("status"));
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const where = { creatorId: c.get("creatorId"), ...(status ? { status } : {}) };
    const [total, rows] = await Promise.all([
      db.creatorEarning.count({ where }),
      db.creatorEarning.findMany({
        where,
        orderBy: { eventAt: "desc" },
        skip: page * 50,
        take: 50,
        select: {
          id: true,
          kind: true,
          method: true,
          amountPaise: true,
          status: true,
          eventAt: true,
          payableAt: true,
          reason: true,
          payout: { select: { reference: true, paidOn: true } },
          user: { select: { name: true } },
        },
      }),
    ]);
    return c.json({
      total,
      earnings: rows.map(({ user, ...e }) => ({ ...e, student: user ? initials(user.name) : "—" })),
    });
  });

  app.get("/payouts", async (c) =>
    c.json(
      await db.creatorPayout.findMany({
        where: { creatorId: c.get("creatorId") },
        orderBy: { paidOn: "desc" },
        take: 200,
        select: {
          id: true,
          amountPaise: true,
          studentsCount: true,
          method: true,
          reference: true,
          paidOn: true,
          payee: true,
        },
      }),
    ),
  );

  /** A new bank account or UPI id: used for payments only after staff approve it. */
  app.post("/bank-accounts", async (c) => {
    const body = await readBody(c, payout);
    if (!body.ok) return body.response;
    const creatorId = c.get("creatorId");
    await db.$transaction(async (tx) => {
      // A newer request replaces an older one still waiting.
      await tx.creatorBankAccount.updateMany({
        where: { creatorId, status: "PENDING" },
        data: {
          status: "REJECTED",
          reviewNote: "replaced by a newer request",
          reviewedAt: new Date(),
        },
      });
      await tx.creatorBankAccount.create({
        data: {
          creatorId,
          status: "PENDING",
          holderName: body.data.holderName,
          accountNumberEnc: body.data.accountNumber ? encrypt(key, body.data.accountNumber) : null,
          accountLast4: body.data.accountNumber?.slice(-4) ?? null,
          ifsc: body.data.ifsc,
          bankName: body.data.bankName,
          upiId: body.data.upiId,
        },
      });
    });
    deps.logger.info({ creatorId }, "creator asked to change payout account");
    return c.json({ ok: true }, 201);
  });

  /** The terms (current version) and whether this creator has accepted it. */
  app.get("/terms", async (c) => {
    const creator = await db.creator.findUniqueOrThrow({
      where: { id: c.get("creatorId") },
      select: { termsVersion: true, termsAcceptedAt: true },
    });
    return c.json({ terms: CREATOR_TERMS, accepted: creator });
  });

  /** Accepts a newer version of the terms. */
  app.post("/terms/accept", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          termsVersion: z.literal(CREATOR_TERMS_VERSION),
          signature: z.string().trim().min(3).max(120),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    await db.creator.update({
      where: { id: c.get("creatorId") },
      data: {
        termsVersion: body.data.termsVersion,
        termsAcceptedAt: new Date(),
        termsAcceptedIp: clientIp(c),
        termsSignature: body.data.signature,
      },
    });
    return c.json({ ok: true });
  });

  return app;
}
