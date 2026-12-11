import type { AttributionMethod, Database, HeardFrom, Prisma, TouchKind } from "@examprep/db";

import { hasPaid, normalizeCode } from "./coupons.ts";
import type { ReferralPolicy } from "./policy.ts";
import { networkHash, type DataKey } from "./secrets.ts";

/**
 * Where each student came from, and which creator (if any) gets the credit.
 *
 * Signals, strongest first:
 *   LINK / CODE / ADMIN  the creator's link (Play install referrer), their typed code, or staff:
 *                        confirmed, and final once given (unless the rules allow switching codes
 *                        before a first purchase, or staff change it);
 *   SELF_REPORT          the student picked the creator in "Where did you hear about us?";
 *   CLICK_MATCH          the creator's link was tapped on the same network (and phone model)
 *                        shortly before the install, but Play didn't pass the referrer on.
 * A stronger signal replaces a weaker one; a weaker one never replaces a stronger one. Every
 * signal is kept in attribution_touches, applied or not.
 */

type Tx = Prisma.TransactionClient;

const RANK: Record<AttributionMethod, number> = {
  LINK: 3,
  CODE: 3,
  ADMIN: 3,
  SELF_REPORT: 2,
  CLICK_MATCH: 1,
};
const CONFIRMED = new Set<AttributionMethod>(["LINK", "CODE", "ADMIN"]);
const TOUCH: Record<AttributionMethod, TouchKind> = {
  LINK: "INSTALL",
  CODE: "CODE",
  ADMIN: "ADMIN",
  SELF_REPORT: "SELF_REPORT",
  CLICK_MATCH: "CLICK_MATCH",
};

export type CreditResult =
  /** The student is now credited to this creator. */
  | "CREDITED"
  /** Already credited to this creator. */
  | "SAME"
  /** Credited to another creator for good. */
  | "LOCKED"
  /** A stronger signal already credits another creator. */
  | "WEAKER"
  /** The creator's own account. */
  | "SELF"
  /** The creator isn't active. */
  | "INACTIVE";

/** Ends unpaid earnings a creator had from this student (they are credited elsewhere now). */
async function reverseUnpaid(tx: Tx, userId: string, creatorId: string, reason: string, now: Date) {
  await tx.creatorEarning.updateMany({
    where: { userId, creatorId, status: { in: ["PENDING", "PAYABLE"] } },
    data: { status: "REVERSED", reversedAt: now, reason },
  });
}

/**
 * Credits a student to a creator if the signal is strong enough (see the module comment).
 * `force` is staff changing it by hand.
 */
export async function credit(
  tx: Tx,
  input: {
    userId: string;
    creatorId: string;
    method: AttributionMethod;
    detail?: Record<string, unknown>;
    force?: boolean;
  },
  policy: ReferralPolicy,
  now: Date,
): Promise<CreditResult> {
  const { userId, creatorId, method } = input;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attribution:${userId}`}))`;
  const creator = await tx.creator.findUnique({
    where: { id: creatorId },
    select: { status: true, userId: true },
  });
  const touch = (applied: boolean, result: CreditResult) =>
    tx.attributionTouch.create({
      data: {
        userId,
        kind: TOUCH[method],
        creatorId,
        applied,
        detail: { ...input.detail, method, result } as Prisma.InputJsonValue,
      },
    });
  if (!creator) return "INACTIVE";
  if (creator.userId === userId) {
    await touch(false, "SELF");
    return "SELF";
  }
  if (creator.status !== "ACTIVE" && !input.force) {
    await touch(false, "INACTIVE");
    return "INACTIVE";
  }

  const existing = await tx.userAttribution.findUnique({ where: { userId } });
  let result: CreditResult = "CREDITED";
  if (existing?.creatorId === creatorId) {
    result = "SAME";
  } else if (!input.force && existing?.creatorId) {
    if (existing.lockedAt) {
      const canSwitch =
        method === "CODE" &&
        policy.discounts.creatorCodeSwitchable &&
        existing.method !== "ADMIN" &&
        !(await hasPaid(tx, userId));
      if (!canSwitch) result = "LOCKED";
    } else if (existing.method && RANK[method] < RANK[existing.method]) {
      result = "WEAKER";
    } else if (method === "CLICK_MATCH" && existing.method === "CLICK_MATCH") {
      result = "WEAKER";
    }
  }

  const upgrade =
    result === "SAME" && existing?.method && RANK[method] > RANK[existing.method] ? true : false;
  if (result === "CREDITED" || upgrade) {
    const data = {
      creatorId,
      method,
      creditedAt: result === "CREDITED" ? now : (existing?.creditedAt ?? now),
      lockedAt: CONFIRMED.has(method) ? now : null,
    };
    await tx.userAttribution.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    if (existing?.creatorId && existing.creatorId !== creatorId)
      await reverseUnpaid(
        tx,
        userId,
        existing.creatorId,
        `credited to another creator (${method})`,
        now,
      );
  }
  await touch(result === "CREDITED" || upgrade, result);
  return result;
}

/** The creator a code belongs to (any status), or null. */
export function creatorByCode(db: Database | Tx, code: string) {
  return db.creator.findUnique({
    where: { code: normalizeCode(code) },
    select: { id: true, name: true, status: true, code: true },
  });
}

/**
 * The app's first report after install: Play's install referrer (UTM tags, plus `code` when the
 * install came through a creator's link), the phone model and the network. Credits the creator
 * of the link; with no creator in the referrer, looks for a recent tap on a creator's link from
 * the same network (and phone model) instead.
 */
export async function recordInstall(
  db: Database,
  key: DataKey,
  userId: string,
  input: {
    installReferrer?: string | null;
    code?: string | null;
    deviceModel?: string | null;
    ip?: string | null;
  },
  policy: ReferralPolicy,
  now = new Date(),
) {
  const referrer = input.installReferrer?.slice(0, 500) ?? null;
  const params = new URLSearchParams(referrer ?? "");
  const code = normalizeCode(input.code ?? params.get("code") ?? "") || null;
  const tags = {
    installReferrer: referrer,
    utmSource: params.get("utm_source")?.slice(0, 100) ?? null,
    utmMedium: params.get("utm_medium")?.slice(0, 100) ?? null,
    utmCampaign: params.get("utm_campaign")?.slice(0, 100) ?? null,
    inviteCode: code,
  };
  const model = input.deviceModel?.trim().toLowerCase().slice(0, 60) || null;

  return db.$transaction(async (tx) => {
    const existing = await tx.userAttribution.findUnique({ where: { userId } });
    // Only the first report fills the install's tags.
    const blanks = Object.fromEntries(
      Object.entries(tags).filter(
        ([k, v]) => v !== null && (!existing || existing[k as keyof typeof existing] === null),
      ),
    );
    if (!existing) await tx.userAttribution.create({ data: { userId, ...blanks } });
    else if (Object.keys(blanks).length)
      await tx.userAttribution.update({ where: { userId }, data: blanks });

    const creator = code ? await creatorByCode(tx, code) : null;
    if (creator) {
      return credit(
        tx,
        { userId, creatorId: creator.id, method: "LINK", detail: { code } },
        policy,
        now,
      );
    }
    await tx.attributionTouch.create({
      data: {
        userId,
        kind: "INSTALL",
        applied: false,
        detail: {
          utmSource: tags.utmSource,
          utmCampaign: tags.utmCampaign,
        } as Prisma.InputJsonValue,
      },
    });
    if (existing?.creatorId) return null;

    // No creator in the referrer: a tap on a creator's link from this network, shortly before?
    const network = networkHash(key, input.ip);
    if (!network) return null;
    const since = new Date(now.getTime() - policy.creators.clickMatchHours * 3_600_000);
    const clicks = await tx.linkClick.findMany({
      where: { networkHash: network, matchedUserId: null, createdAt: { gte: since, lte: now } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, creatorId: true, deviceModel: true, createdAt: true },
    });
    // The same phone model when both sides know it; never a different one.
    const click = clicks.find((c) => !model || !c.deviceModel || c.deviceModel === model);
    if (!click) return null;
    const result = await credit(
      tx,
      {
        userId,
        creatorId: click.creatorId,
        method: "CLICK_MATCH",
        detail: {
          clickedAt: click.createdAt,
          sameModel: Boolean(model && click.deviceModel === model),
        },
      },
      policy,
      now,
    );
    if (result === "CREDITED")
      await tx.linkClick.update({
        where: { id: click.id },
        data: { matchedUserId: userId, matchedAt: now },
      });
    return result;
  });
}

/**
 * "Where did you hear about us?" from onboarding (or Me → settings): the channel, and the
 * creator when they picked one.
 */
export async function recordHeardFrom(
  db: Database,
  userId: string,
  input: { heardFrom: HeardFrom; creatorId?: string | null; text?: string | null },
  policy: ReferralPolicy,
  now = new Date(),
) {
  return db.$transaction(async (tx) => {
    const data = { heardFrom: input.heardFrom, heardFromText: input.text?.slice(0, 120) || null };
    await tx.userAttribution.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    if (!input.creatorId) {
      await tx.attributionTouch.create({
        data: {
          userId,
          kind: "SELF_REPORT",
          applied: false,
          detail: { heardFrom: input.heardFrom, text: data.heardFromText } as Prisma.InputJsonValue,
        },
      });
      return null;
    }
    const creator = await tx.creator.findFirst({
      where: { id: input.creatorId, status: "ACTIVE", isListed: true },
      select: { id: true },
    });
    if (!creator) return "INACTIVE" as const;
    return credit(
      tx,
      {
        userId,
        creatorId: creator.id,
        method: "SELF_REPORT",
        detail: { heardFrom: input.heardFrom },
      },
      policy,
      now,
    );
  });
}

/** A student typed a creator's code. */
export async function applyCreatorCode(
  db: Database,
  userId: string,
  creatorId: string,
  code: string,
  policy: ReferralPolicy,
  now = new Date(),
) {
  return db.$transaction((tx) =>
    credit(tx, { userId, creatorId, method: "CODE", detail: { code } }, policy, now),
  );
}

/** Staff credit a student to a creator by hand, or take the credit away (creatorId null). */
export async function staffCredit(
  tx: Tx,
  input: { userId: string; creatorId: string | null; staffId: string; note: string },
  policy: ReferralPolicy,
  now = new Date(),
) {
  if (input.creatorId)
    return credit(
      tx,
      {
        userId: input.userId,
        creatorId: input.creatorId,
        method: "ADMIN",
        force: true,
        detail: { staffId: input.staffId, note: input.note },
      },
      policy,
      now,
    );
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`attribution:${input.userId}`}))`;
  const existing = await tx.userAttribution.findUnique({ where: { userId: input.userId } });
  if (existing?.creatorId) {
    await tx.userAttribution.update({
      where: { userId: input.userId },
      data: { creatorId: null, method: null, lockedAt: null, creditedAt: null },
    });
    await reverseUnpaid(tx, input.userId, existing.creatorId, "credit removed by staff", now);
  }
  await tx.attributionTouch.create({
    data: {
      userId: input.userId,
      kind: "ADMIN",
      applied: true,
      detail: { removed: existing?.creatorId ?? null, staffId: input.staffId, note: input.note },
    },
  });
  return "CREDITED" as const;
}

/** What the app needs: who the student is credited to, and whether to ask where they heard. */
export async function attributionView(db: Database, userId: string) {
  const row = await db.userAttribution.findUnique({
    where: { userId },
    select: {
      method: true,
      heardFrom: true,
      creator: { select: { id: true, name: true, code: true, status: true } },
    },
  });
  const creator = row?.creator?.status === "ACTIVE" ? row.creator : null;
  return {
    creator: creator ? { id: creator.id, name: creator.name, code: creator.code } : null,
    method: creator ? row!.method : null,
    heardFrom: row?.heardFrom ?? null,
    // Not asked when a link or code already says where they came from.
    askHeardFrom:
      !row?.heardFrom && !(creator && (row?.method === "LINK" || row?.method === "CODE")),
  };
}
