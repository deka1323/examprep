import { Prisma } from "@examprep/db";
import { z } from "zod";

import { COUPON_CODE, eligibility, normalizeCode } from "../billing/coupons.ts";
import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { isUniqueViolation, readBody } from "./http.ts";

const uuid = z.uuid();
const when = z.iso.datetime({ offset: true });

const couponFields = {
  code: z
    .string()
    .transform(normalizeCode)
    .pipe(z.string().regex(COUPON_CODE, "3–24 letters, digits or hyphens")),
  kind: z.enum(["PLAY_OFFER", "FREE_DAYS"]),
  offerId: uuid.nullable(),
  grantTier: z.enum(["BASIC", "PRO"]).nullable(),
  grantDays: z.number().int().min(1).max(365).nullable(),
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

export function registerCoupons(app: AdminApp, { db }: AdminDeps) {
  // ---- Coupons -------------------------------------------------------------------------------
  app.get("/coupons", async (c) =>
    c.json(
      await db.coupon.findMany({
        orderBy: { createdAt: "desc" },
        take: 500,
        include: {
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
    if (await db.creator.count({ where: { code: body.data.code } }))
      return c.json({ error: "DUPLICATE", message: "a creator already uses that code" }, 409);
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
