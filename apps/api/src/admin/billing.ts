import type { Prisma } from "@examprep/db";
import { z } from "zod";

import {
  DEFAULT_TIERS,
  forgetAccess,
  forgetTiers,
  tierConfig,
  tiersWithDefaults,
} from "../billing/access.ts";
import type { Auth } from "../auth.ts";
import type { Redis } from "../redis.ts";
import { deleteStudent } from "../student/account.ts";
import {
  DEFAULT_SIGNUP,
  forgetSignupConfig,
  signupConfig,
  signupWithDefaults,
} from "../student/signup.ts";
import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const uuid = z.uuid();
const when = z.iso.datetime({ offset: true });

const studentQuery = z.object({
  q: z.string().trim().max(200).default(""),
  kind: z.enum(["registered", "guest", "all"]).default("registered"),
  plan: z.enum(["all", "pro", "basic"]).default("all"),
  sort: z.enum(["createdAt", "name"]).default("createdAt"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** What the paywall lists under a plan, in both languages. */
const features = z
  .array(
    z
      .object({ en: z.string().trim().min(1).max(120), as: z.string().trim().max(120).nullable() })
      .strict(),
  )
  .max(12);

const planFields = {
  code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "lowercase words joined by hyphens"),
  nameEn: z.string().trim().min(2).max(80),
  nameAs: z.string().trim().min(1).max(80).nullable(),
  tier: z.enum(["BASIC", "PRO"]),
  scope: z.enum(["SINGLE_EXAM", "ALL_EXAMS"]),
  billing: z.enum(["SUBSCRIPTION", "EXAM_PASS"]),
  playProductId: z.string().regex(/^[a-z0-9][a-z0-9._]{0,98}$/, "a Play product id"),
  playBasePlanId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "a Play base plan id")
    .nullable(),
  examPaperId: uuid.nullable(),
  displayPricePaise: z.number().int().min(0).max(10_000_000),
  features,
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
};
const planCreate = z
  .object({
    ...planFields,
    nameAs: planFields.nameAs.default(null),
    playBasePlanId: planFields.playBasePlanId.default(null),
    examPaperId: planFields.examPaperId.default(null),
    features: features.default([]),
    isActive: z.boolean().default(false),
    sortOrder: planFields.sortOrder.default(0),
  })
  .strict();
const planPatch = z.object(planFields).partial().strict();

/** Subscriptions are sold through a base plan; exam passes are one-time products without one. */
function planProblem(plan: {
  billing: string;
  playBasePlanId: string | null;
  scope: string;
  examPaperId: string | null;
}) {
  if (plan.billing === "SUBSCRIPTION" && !plan.playBasePlanId)
    return "a subscription needs its Play base plan id";
  if (plan.billing === "EXAM_PASS" && plan.playBasePlanId)
    return "an exam pass is a one-time product: no base plan";
  if (plan.scope === "ALL_EXAMS" && plan.examPaperId)
    return "an all-exams plan can't be tied to one paper";
  return null;
}

const offerFields = {
  playOfferId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "a Play offer id"),
  kind: z.enum(["INTRO", "FREE_TRIAL", "DISCOUNT", "SEASONAL", "CREATOR", "WIN_BACK", "COMBINED"]),
  labelEn: z.string().trim().min(2).max(80),
  labelAs: z.string().trim().min(1).max(80).nullable(),
  discountPct: z.number().int().min(1).max(100).nullable(),
  freeDays: z.number().int().min(1).max(365).nullable(),
  /** One-time products: the price with this offer, in paise, exactly as set up in Play. */
  pricePaise: z.number().int().min(0).max(10_000_000).nullable(),
  isAutoApplied: z.boolean(),
  validFrom: when.nullable(),
  validUntil: when.nullable(),
  isActive: z.boolean(),
};
const offerCreate = z
  .object({
    ...offerFields,
    labelAs: offerFields.labelAs.default(null),
    discountPct: offerFields.discountPct.default(null),
    freeDays: offerFields.freeDays.default(null),
    pricePaise: offerFields.pricePaise.default(null),
    isAutoApplied: z.boolean().default(false),
    validFrom: offerFields.validFrom.default(null),
    validUntil: offerFields.validUntil.default(null),
    isActive: z.boolean().default(true),
  })
  .strict();
const offerPatch = z.object(offerFields).partial().strict();

const dates = <T extends { validFrom?: string | null; validUntil?: string | null }>(body: T) => ({
  ...body,
  ...(body.validFrom !== undefined
    ? { validFrom: body.validFrom ? new Date(body.validFrom) : null }
    : {}),
  ...(body.validUntil !== undefined
    ? { validUntil: body.validUntil ? new Date(body.validUntil) : null }
    : {}),
});

/** Plans, offers, tier limits, and each student's purchases and access. */
export function registerBilling(
  app: AdminApp,
  { db, redis, auth }: AdminDeps & { redis: Redis; auth: Auth },
) {
  // ---- Plans ----------------------------------------------------------------------------------
  app.get("/plans", async (c) =>
    c.json(
      await db.plan.findMany({
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: {
          examPaper: { select: { id: true, nameEn: true } },
          offers: { orderBy: { playOfferId: "asc" } },
          _count: { select: { purchases: true } },
        },
      }),
    ),
  );

  app.post("/plans", async (c) => {
    const body = await readBody(c, planCreate);
    if (!body.ok) return body.response;
    const problem = planProblem(body.data);
    if (problem) return c.json({ error: "VALIDATION", message: problem }, 400);
    const staff = c.get("staff");
    try {
      const plan = await db.$transaction(async (tx) => {
        const created = await tx.plan.create({
          data: { ...body.data, features: body.data.features as Prisma.InputJsonValue },
        });
        await audit(tx, {
          actorId: staff.id,
          action: "plan.create",
          entity: "plan",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(plan, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "code or Play product already used" }, 409);
      throw error;
    }
  });

  app.patch("/plans/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, planPatch);
    if (!body.ok) return body.response;
    const before = await db.plan.findUnique({
      where: { id: id.data },
      include: { _count: { select: { purchases: true } } },
    });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const next = { ...before, ...body.data };
    const problem = planProblem(next);
    if (problem) return c.json({ error: "VALIDATION", message: problem }, 400);
    // Once sold, what a plan *is* stays fixed: past purchases must keep meaning the same thing.
    const fixed = ["tier", "scope", "billing", "playProductId", "playBasePlanId", "examPaperId"];
    if (
      before._count.purchases > 0 &&
      fixed.some(
        (key) =>
          key in body.data &&
          body.data[key as keyof typeof body.data] !== before[key as keyof typeof before],
      )
    )
      return c.json(
        {
          error: "LOCKED",
          message: "this plan has purchases: create a new plan instead of changing what it sells",
        },
        409,
      );
    const staff = c.get("staff");
    try {
      const plan = await db.$transaction(async (tx) => {
        const updated = await tx.plan.update({
          where: { id: id.data },
          data: {
            ...body.data,
            ...(body.data.features
              ? { features: body.data.features as Prisma.InputJsonValue }
              : {}),
          },
        });
        await audit(tx, {
          actorId: staff.id,
          action: "plan.update",
          entity: "plan",
          entityId: id.data,
          before,
          after: updated,
        });
        return updated;
      });
      return c.json(plan);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "code or Play product already used" }, 409);
      throw error;
    }
  });

  // ---- Offers (created in Play Console first; this tells the app when to show them) ----------
  /** Every offer, with how often it was bought and what uses it (codes, creators). */
  app.get("/offers", async (c) =>
    c.json(
      await db.playOffer.findMany({
        orderBy: [{ plan: { sortOrder: "asc" } }, { playOfferId: "asc" }],
        include: {
          plan: {
            select: {
              id: true,
              code: true,
              nameEn: true,
              billing: true,
              playProductId: true,
              displayPricePaise: true,
            },
          },
          coupons: { select: { id: true, code: true, isActive: true } },
          creators: { select: { id: true, name: true, code: true } },
          _count: { select: { purchases: true } },
        },
      }),
    ),
  );

  app.post("/plans/:id/offers", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, offerCreate);
    if (!body.ok) return body.response;
    const plan = await db.plan.findUnique({
      where: { id: id.data },
      select: { billing: true, displayPricePaise: true },
    });
    if (!plan) return c.json({ error: "NOT_FOUND" }, 404);
    // One-time products (the Pro pass) take Play discount offers, priced in rupees.
    if (plan.billing === "EXAM_PASS" && body.data.pricePaise === null)
      return c.json(
        { error: "VALIDATION", message: "give the offer's price (as set up in Play)" },
        400,
      );
    if (body.data.pricePaise !== null && body.data.pricePaise >= plan.displayPricePaise)
      return c.json(
        { error: "VALIDATION", message: "the offer price must be below the regular price" },
        400,
      );
    const staff = c.get("staff");
    try {
      const offer = await db.$transaction(async (tx) => {
        const created = await tx.playOffer.create({
          data: { ...dates(body.data), planId: id.data },
        });
        await audit(tx, {
          actorId: staff.id,
          action: "offer.create",
          entity: "play_offer",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(offer, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "this plan already has that offer" }, 409);
      throw error;
    }
  });

  app.patch("/offers/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, offerPatch);
    if (!body.ok) return body.response;
    const before = await db.playOffer.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const offer = await db.$transaction(async (tx) => {
      const updated = await tx.playOffer.update({ where: { id: id.data }, data: dates(body.data) });
      await audit(tx, {
        actorId: staff.id,
        action: "offer.update",
        entity: "play_offer",
        entityId: id.data,
        before,
        after: updated,
      });
      return updated;
    });
    return c.json(offer);
  });

  // ---- Tier limits (remote config) ----------------------------------------------------------
  app.get("/tiers", async (c) => {
    const row = await db.appConfig.findUnique({ where: { key: "tiers" } });
    return c.json({
      value: tiersWithDefaults(row?.value),
      isDefault: !row,
      defaults: DEFAULT_TIERS,
    });
  });

  app.put("/tiers", async (c) => {
    const body = await readBody(c, tierConfig);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: "tiers" } });
      const value = body.data as Prisma.InputJsonValue;
      await tx.appConfig.upsert({
        where: { key: "tiers" },
        create: {
          key: "tiers",
          value,
          description: "What each plan tier may do",
          updatedById: staff.id,
        },
        update: { value, version: { increment: 1 }, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "config.update",
        entity: "app_config",
        entityId: "tiers",
        before: before?.value,
        after: body.data,
      });
    });
    await forgetTiers(redis);
    return c.json(body.data);
  });

  // ---- When guests are asked to sign up (remote config) ----------------------------------------
  app.get("/signup-config", async (c) => {
    const row = await db.appConfig.findUnique({ where: { key: "signup" } });
    // The last 30 days: how each ask did.
    const asks = await db.$queryRaw<Array<{ moment: string; action: string; n: bigint }>>`
      SELECT moment, action::text AS action, count(*) AS n
        FROM signup_prompts
       WHERE created_at > now() - interval '30 days'
       GROUP BY moment, action`;
    return c.json({
      value: signupWithDefaults(row?.value),
      isDefault: !row,
      defaults: DEFAULT_SIGNUP,
      asks: asks.map((r) => ({ moment: r.moment, action: r.action, count: Number(r.n) })),
    });
  });

  app.put("/signup-config", async (c) => {
    const body = await readBody(c, signupConfig);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: "signup" } });
      const value = body.data as Prisma.InputJsonValue;
      await tx.appConfig.upsert({
        where: { key: "signup" },
        create: {
          key: "signup",
          value,
          description: "When guests are asked to sign up",
          updatedById: staff.id,
        },
        update: { value, version: { increment: 1 }, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "config.update",
        entity: "app_config",
        entityId: "signup",
        before: before?.value,
        after: body.data,
      });
    });
    await forgetSignupConfig(redis);
    return c.json(body.data);
  });

  // ---- A student's plan ------------------------------------------------------------------------
  /**
   * Every student, newest first, a page at a time. `q` narrows it to part of a name, email or
   * phone number, or one user id (which finds guests too, whatever `kind` says).
   */
  app.get("/students", async (c) => {
    const query = studentQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "VALIDATION", issues: query.error.issues }, 400);
    const { q, kind, plan, sort, dir, page, pageSize } = query.data;
    const now = new Date();
    const active = { revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } };
    const where: Prisma.UserWhereInput = { kind: "STUDENT", deletedAt: null };
    if (uuid.safeParse(q).success) where.id = q;
    else {
      if (kind !== "all") where.isAnonymous = kind === "guest";
      if (q) {
        // "98765 43210" and "+91-98765-43210" both find the number.
        const digits = /^[\d\s()+-]+$/.test(q) ? q.replace(/\D/g, "") : "";
        where.OR = [
          { profile: { displayName: { contains: q, mode: "insensitive" } } },
          // Guests and phone-only accounts have a made-up address: never match on it.
          {
            email: { contains: q, mode: "insensitive" },
            isAnonymous: false,
            NOT: { email: { endsWith: ".invalid" } },
          },
          ...(digits ? [{ phoneNumber: { contains: digits } }] : []),
        ];
      }
    }
    if (plan === "pro") where.entitlements = { some: active };
    if (plan === "basic") where.entitlements = { none: active };
    const [total, users] = await Promise.all([
      db.user.count({ where }),
      db.user.findMany({
        where,
        orderBy: [
          sort === "name" ? { profile: { displayName: dir } } : { createdAt: dir },
          { id: dir },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          isAnonymous: true,
          phoneNumber: true,
          createdAt: true,
          profile: { select: { displayName: true } },
          entitlements: {
            where: active,
            orderBy: { endsAt: "desc" },
            take: 1,
            select: { endsAt: true, source: true },
          },
        },
      }),
    ]);
    const real = (u: { isAnonymous: boolean; email: string }) =>
      !u.isAnonymous && !u.email.endsWith(".invalid");
    return c.json({
      total,
      items: users.map(({ entitlements, ...u }) => ({
        ...u,
        email: real(u) ? u.email : null,
        /** The plan in force, and when it ends; null on Basic (free). */
        pro: entitlements[0] ?? null,
      })),
    });
  });

  /**
   * Deletes a student who asked by email (/legal/delete-account promises this within 30 days).
   * Owner only. The audit log keeps the account's id, never who it was.
   */
  app.delete("/students/:id", async (c) => {
    const staff = c.get("staff");
    if (staff.role !== "admin")
      return c.json({ error: "FORBIDDEN", message: "only the owner can delete a student" }, 403);
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ confirm: z.literal("DELETE") }).strict());
    if (!body.ok) return body.response;
    const user = await db.user.findFirst({
      where: { id: id.data, kind: "STUDENT" },
      select: { creatorProfile: { select: { id: true } } },
    });
    if (!user) return c.json({ error: "NOT_FOUND" }, 404);
    // Creators have payouts and tax records on their account.
    if (user.creatorProfile)
      return c.json({ error: "LOCKED", message: "this account belongs to a creator" }, 409);
    await deleteStudent({ auth, redis }, id.data);
    await audit(db, {
      actorId: staff.id,
      action: "student.delete",
      entity: "users",
      entityId: id.data,
    });
    return c.body(null, 204);
  });

  app.get("/students/:id/billing", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const [user, purchases, entitlements] = await Promise.all([
      db.user.findFirst({
        where: { id: id.data, kind: "STUDENT" },
        select: { id: true, phoneNumber: true, profile: { select: { displayName: true } } },
      }),
      db.purchase.findMany({
        where: { userId: id.data },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          state: true,
          orderId: true,
          autoRenewing: true,
          acknowledged: true,
          pricePaise: true,
          startsAt: true,
          expiresAt: true,
          createdAt: true,
          plan: { select: { code: true, nameEn: true } },
          examPaper: { select: { nameEn: true } },
        },
      }),
      db.entitlement.findMany({
        where: { userId: id.data },
        orderBy: { endsAt: "desc" },
        include: { examPaper: { select: { nameEn: true } } },
      }),
    ]);
    if (!user) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({ user, purchases, entitlements });
  });

  /** Staff grants: support goodwill, a payment problem, a giveaway winner. Always with a reason. */
  app.post("/students/:id/entitlements", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z
        .object({
          tier: z.enum(["BASIC", "PRO"]),
          examPaperId: uuid.nullable().default(null),
          days: z.number().int().min(1).max(400),
          note: z.string().trim().min(3).max(300),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const user = await db.user.count({ where: { id: id.data, kind: "STUDENT" } });
    if (!user) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const now = new Date();
    const grant = await db.$transaction(async (tx) => {
      const created = await tx.entitlement.create({
        data: {
          userId: id.data,
          tier: body.data.tier,
          examPaperId: body.data.examPaperId,
          source: "STAFF_GRANT",
          startsAt: now,
          endsAt: new Date(now.getTime() + body.data.days * 86_400_000),
          note: body.data.note,
        },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "entitlement.grant",
        entity: "entitlement",
        entityId: created.id,
        after: created,
      });
      return created;
    });
    await forgetAccess(redis, id.data);
    return c.json(grant, 201);
  });

  /** Ends a grant now. Paid access is ended by refunding in Play (the notification does the rest). */
  app.post("/entitlements/:id/revoke", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const before = await db.entitlement.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    if (before.source === "PURCHASE")
      return c.json(
        { error: "LOCKED", message: "refund the purchase in Play Console to end paid access" },
        409,
      );
    const staff = c.get("staff");
    const now = new Date();
    const updated = await db.$transaction(async (tx) => {
      const row = await tx.entitlement.update({
        where: { id: id.data },
        data: { revokedAt: now, endsAt: before.endsAt > now ? now : before.endsAt },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "entitlement.revoke",
        entity: "entitlement",
        entityId: id.data,
        before,
        after: row,
      });
      return row;
    });
    await forgetAccess(redis, before.userId);
    return c.json(updated);
  });
}
