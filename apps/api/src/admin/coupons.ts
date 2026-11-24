import { Prisma } from "@examprep/db";
import { z } from "zod";

import { COUPON_CODE, eligibility, normalizeCode } from "../billing/coupons.ts";
import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const uuid = z.uuid();
const when = z.iso.datetime({ offset: true });
const IST_OFFSET_MS = 5.5 * 3_600_000;

const creatorFields = {
  name: z.string().trim().min(2).max(120),
  channelUrl: z.url().max(300).nullable(),
  contact: z.string().trim().max(200).nullable(),
  /** Basis points: 1000 = 10% of the revenue from students they brought. */
  revShareBps: z.number().int().min(0).max(5000),
  isActive: z.boolean(),
};

const couponFields = {
  code: z
    .string()
    .transform(normalizeCode)
    .pipe(z.string().regex(COUPON_CODE, "3–24 letters, digits or hyphens")),
  kind: z.enum(["PLAY_OFFER", "FREE_DAYS"]),
  offerId: uuid.nullable(),
  grantTier: z.enum(["BASIC", "PRO"]).nullable(),
  grantDays: z.number().int().min(1).max(365).nullable(),
  creatorId: uuid.nullable(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable(),
  perUserLimit: z.number().int().min(1).max(10),
  eligibility: eligibility.nullable(),
  validFrom: when.nullable(),
  validUntil: when.nullable(),
  isActive: z.boolean(),
};
const couponCreate = z
  .object({
    ...couponFields,
    offerId: couponFields.offerId.default(null),
    grantTier: couponFields.grantTier.default(null),
    grantDays: couponFields.grantDays.default(null),
    creatorId: couponFields.creatorId.default(null),
    maxRedemptions: couponFields.maxRedemptions.default(null),
    perUserLimit: couponFields.perUserLimit.default(1),
    eligibility: couponFields.eligibility.default(null),
    validFrom: couponFields.validFrom.default(null),
    validUntil: couponFields.validUntil.default(null),
    isActive: z.boolean().default(true),
  })
  .strict();
const couponPatch = z
  .object({
    creatorId: couponFields.creatorId,
    maxRedemptions: couponFields.maxRedemptions,
    perUserLimit: couponFields.perUserLimit,
    eligibility: couponFields.eligibility,
    validFrom: couponFields.validFrom,
    validUntil: couponFields.validUntil,
    isActive: couponFields.isActive,
  })
  .partial()
  .strict();

/** A coupon gives exactly one thing: a Play offer, or free days of a tier. */
function couponProblem(c: {
  kind: string;
  offerId: string | null;
  grantTier: string | null;
  grantDays: number | null;
}) {
  if (c.kind === "PLAY_OFFER" && (!c.offerId || c.grantTier || c.grantDays))
    return "a Play-offer coupon needs an offer and no free days";
  if (c.kind === "FREE_DAYS" && (c.offerId || !c.grantTier || !c.grantDays))
    return "a free-days coupon needs a tier and a number of days, and no offer";
  return null;
}

const dates = <T extends { validFrom?: string | null; validUntil?: string | null }>(body: T) => ({
  ...body,
  ...(body.validFrom !== undefined
    ? { validFrom: body.validFrom ? new Date(body.validFrom) : null }
    : {}),
  ...(body.validUntil !== undefined
    ? { validUntil: body.validUntil ? new Date(body.validUntil) : null }
    : {}),
});

const json = (value: unknown) =>
  value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);

/** IST calendar month "YYYY-MM" → [start, end) instants. */
export function monthRange(month: string): [Date, Date] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
  return [start, end];
}

export function registerCoupons(app: AdminApp, { db }: AdminDeps) {
  // ---- Creators ------------------------------------------------------------------------------
  /**
   * Creators with their numbers for a month (IST): students they brought (first touch), codes
   * used, plans bought by their students that month, the revenue and their share of it.
   */
  app.get("/creators", async (c) => {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(c.req.query("month") ?? "")
      ? c.req.query("month")!
      : new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 7);
    const [start, end] = monthRange(month);
    const creators = await db.creator.findMany({
      orderBy: { createdAt: "asc" },
      include: { coupons: { select: { id: true, code: true, kind: true, isActive: true } } },
    });
    const stats = await db.$queryRaw<
      Array<{
        creator_id: string;
        students: bigint;
        new_students: bigint;
        redemptions: bigint;
        purchases: bigint;
        revenue_paise: bigint | null;
      }>
    >`
      SELECT c.id AS creator_id,
        (SELECT count(*) FROM user_attributions ua WHERE ua.creator_id = c.id) AS students,
        (SELECT count(*) FROM user_attributions ua
          WHERE ua.creator_id = c.id AND ua.created_at >= ${start} AND ua.created_at < ${end}) AS new_students,
        (SELECT count(*) FROM coupon_redemptions r JOIN coupons k ON k.id = r.coupon_id
          WHERE k.creator_id = c.id AND r.redeemed_at >= ${start} AND r.redeemed_at < ${end}) AS redemptions,
        (SELECT count(*) FROM purchases p JOIN user_attributions ua ON ua.user_id = p.user_id
          WHERE ua.creator_id = c.id AND p.created_at >= ${start} AND p.created_at < ${end}
            AND p.state NOT IN ('PENDING', 'REVOKED', 'REFUNDED')) AS purchases,
        (SELECT sum(p.price_paise) FROM purchases p JOIN user_attributions ua ON ua.user_id = p.user_id
          WHERE ua.creator_id = c.id AND p.created_at >= ${start} AND p.created_at < ${end}
            AND p.state NOT IN ('PENDING', 'REVOKED', 'REFUNDED')) AS revenue_paise
      FROM creators c`;
    const byId = new Map(stats.map((s) => [s.creator_id, s]));
    return c.json({
      month,
      creators: creators.map((creator) => {
        const s = byId.get(creator.id);
        const revenue = Number(s?.revenue_paise ?? 0);
        return {
          ...creator,
          stats: {
            students: Number(s?.students ?? 0),
            newStudents: Number(s?.new_students ?? 0),
            redemptions: Number(s?.redemptions ?? 0),
            purchases: Number(s?.purchases ?? 0),
            revenuePaise: revenue,
            sharePaise: Math.floor((revenue * creator.revShareBps) / 10_000),
          },
        };
      }),
    });
  });

  app.post("/creators", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          ...creatorFields,
          channelUrl: creatorFields.channelUrl.default(null),
          contact: creatorFields.contact.default(null),
          revShareBps: creatorFields.revShareBps.default(0),
          isActive: z.boolean().default(true),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    const creator = await db.$transaction(async (tx) => {
      const created = await tx.creator.create({ data: body.data });
      await audit(tx, {
        actorId: staff.id,
        action: "creator.create",
        entity: "creator",
        entityId: created.id,
        after: created,
      });
      return created;
    });
    return c.json(creator, 201);
  });

  app.patch("/creators/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object(creatorFields).partial().strict());
    if (!body.ok) return body.response;
    const before = await db.creator.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    const staff = c.get("staff");
    const creator = await db.$transaction(async (tx) => {
      const updated = await tx.creator.update({ where: { id: id.data }, data: body.data });
      await audit(tx, {
        actorId: staff.id,
        action: "creator.update",
        entity: "creator",
        entityId: id.data,
        before,
        after: updated,
      });
      return updated;
    });
    return c.json(creator);
  });

  // ---- Coupons -------------------------------------------------------------------------------
  app.get("/coupons", async (c) =>
    c.json(
      await db.coupon.findMany({
        orderBy: { createdAt: "desc" },
        take: 500,
        include: {
          creator: { select: { id: true, name: true } },
          offer: {
            select: {
              id: true,
              playOfferId: true,
              labelEn: true,
              plan: { select: { code: true, nameEn: true } },
            },
          },
        },
      }),
    ),
  );

  app.post("/coupons", async (c) => {
    const body = await readBody(c, couponCreate);
    if (!body.ok) return body.response;
    const problem = couponProblem(body.data);
    if (problem) return c.json({ error: "VALIDATION", message: problem }, 400);
    if (body.data.offerId) {
      const offer = await db.playOffer.count({ where: { id: body.data.offerId } });
      if (!offer) return c.json({ error: "VALIDATION", message: "no such offer" }, 400);
    }
    const staff = c.get("staff");
    try {
      const coupon = await db.$transaction(async (tx) => {
        const created = await tx.coupon.create({
          data: (({ eligibility: rules, ...rest }) => ({
            ...dates(rest),
            eligibility: json(rules),
          }))(body.data),
        });
        await audit(tx, {
          actorId: staff.id,
          action: "coupon.create",
          entity: "coupon",
          entityId: created.id,
          after: created,
        });
        return created;
      });
      return c.json(coupon, 201);
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: "DUPLICATE", message: "that code already exists" }, 409);
      throw error;
    }
  });

  /** What a coupon gives is fixed once created; who may use it, and until when, can change. */
  app.patch("/coupons/:id", async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, couponPatch);
    if (!body.ok) return body.response;
    const before = await db.coupon.findUnique({ where: { id: id.data } });
    if (!before) return c.json({ error: "NOT_FOUND" }, 404);
    if (
      body.data.maxRedemptions !== undefined &&
      body.data.maxRedemptions !== null &&
      body.data.maxRedemptions < before.redemptionCount
    )
      return c.json(
        { error: "VALIDATION", message: `already used ${before.redemptionCount} times` },
        400,
      );
    const staff = c.get("staff");
    const coupon = await db.$transaction(async (tx) => {
      const updated = await tx.coupon.update({
        where: { id: id.data },
        data: (({ eligibility: rules, ...rest }) => ({
          ...dates(rest),
          ...(rules !== undefined ? { eligibility: json(rules) } : {}),
        }))(body.data),
      });
      await audit(tx, {
        actorId: staff.id,
        action: "coupon.update",
        entity: "coupon",
        entityId: id.data,
        before,
        after: updated,
      });
      return updated;
    });
    return c.json(coupon);
  });
}
