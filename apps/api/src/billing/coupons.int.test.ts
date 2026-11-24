import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";
import type { PlayApi, PlayPurchase } from "./play.ts";

const purchases = new Map<string, PlayPurchase>();
const fakePlay: PlayApi = {
  getPurchase: async (_kind, _productId, token) => purchases.get(token) ?? null,
  acknowledge: async () => undefined,
};

const { runtime, sentCodes } = createTestRuntime({ overrides: { play: fakePlay } });
const ids: Record<string, string> = {};
let staffCookie = "";

async function admin<T>(method: string, path: string, body?: unknown, status = 200) {
  const res = await jsonRequest(runtime, method, `/admin/v1${path}`, body, staffCookie);
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

async function call<T>(method: string, path: string, body: unknown, token: string, status = 200) {
  const res = await runtime.app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

async function guest() {
  return (
    await runtime.app.request("/api/auth/sign-in/anonymous", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
  ).headers.get("set-auth-token")!;
}

async function member(phone: string) {
  const anon = await guest();
  await call("POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone }, anon);
  const res = await runtime.app.request("/api/auth/phone-number/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ phoneNumber: phone, code: sentCodes.get(phone) }),
  });
  const token = res.headers.get("set-auth-token")!;
  const { accountId } = await call<{ accountId: string }>("GET", "/v1/plans", undefined, token);
  return { token, id: accountId };
}

const redeem = (token: string, code: string, status = 200) =>
  call<Record<string, unknown>>("POST", "/v1/coupons/redeem", { code }, token, status);

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, plans, creators, coupons, app_config, audit_logs RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  staffCookie = await signIn(runtime, "owner@example.test", "a-long-test-password");

  const plan = await admin<{ id: string }>(
    "POST",
    "/plans",
    {
      code: "pro-monthly",
      nameEn: "Pro monthly",
      tier: "PRO",
      scope: "ALL_EXAMS",
      billing: "SUBSCRIPTION",
      playProductId: "pro",
      playBasePlanId: "monthly",
      displayPricePaise: 19900,
      isActive: true,
    },
    201,
  );
  const offer = await admin<{ id: string }>(
    "POST",
    `/plans/${plan.id}/offers`,
    { playOfferId: "creator-30", kind: "CREATOR", labelEn: "Creator offer", discountPct: 30 },
    201,
  );
  const creator = await admin<{ id: string }>(
    "POST",
    "/creators",
    { name: "Asha Study Channel", revShareBps: 1000 },
    201,
  );
  ids.plan = plan.id;
  ids.offer = offer.id;
  ids.creator = creator.id;
});

afterAll(async () => {
  await runtime.close();
});

describe("coupons", () => {
  it("checks what a coupon gives when it's created", async () => {
    await admin("POST", "/coupons", { code: "bad", kind: "FREE_DAYS", grantTier: "PRO" }, 400);
    await admin("POST", "/coupons", { code: "X", kind: "FREE_DAYS" }, 400);
    await admin("POST", "/coupons", { code: "OFFER1", kind: "PLAY_OFFER" }, 400);
    await admin(
      "POST",
      "/coupons",
      { code: "week free", kind: "FREE_DAYS", grantTier: "PRO", grantDays: 7, maxRedemptions: 1 },
      201,
    );
    await admin(
      "POST",
      "/coupons",
      { code: "WEEKFREE", kind: "FREE_DAYS", grantTier: "PRO", grantDays: 7 },
      409,
    );
  });

  it("grants free days once per student, until the coupon is used up", async () => {
    const anon = await guest();
    await redeem(anon, "WEEKFREE", 403);

    const asha = await member("+919866666661");
    await redeem(asha.token, "nope", 404);
    const got = await redeem(asha.token, "weekfree");
    expect(got).toMatchObject({ kind: "FREE_DAYS", tier: "PRO", days: 7 });
    expect((got.plan as { tier: string }).tier).toBe("PRO");

    const bina = await member("+919866666662");
    expect(await redeem(bina.token, "WEEKFREE", 409)).toEqual({ error: "USED_UP" });

    await admin(
      "POST",
      "/coupons",
      { code: "TWICE", kind: "FREE_DAYS", grantTier: "BASIC", grantDays: 3 },
      201,
    );
    await redeem(bina.token, "TWICE");
    expect(await redeem(bina.token, "TWICE", 409)).toEqual({ error: "ALREADY_USED" });
  });

  it("keeps coupons to the students they are meant for", async () => {
    await admin(
      "POST",
      "/coupons",
      {
        code: "WINBACK",
        kind: "FREE_DAYS",
        grantTier: "PRO",
        grantDays: 7,
        eligibility: { lapsedOnly: true },
      },
      201,
    );
    const dev = await member("+919866666663");
    expect(await redeem(dev.token, "WINBACK", 409)).toEqual({ error: "NOT_ELIGIBLE" });
  });

  it("unlocks a creator's Play offer, then counts it when the purchase arrives", async () => {
    await admin(
      "POST",
      "/coupons",
      { code: "ASHA30", kind: "PLAY_OFFER", offerId: ids.offer, creatorId: ids.creator },
      201,
    );
    const ravi = await member("+919866666664");
    const offer = await redeem(ravi.token, "asha30");
    expect(offer).toMatchObject({
      kind: "PLAY_OFFER",
      code: "ASHA30",
      playProductId: "pro",
      playOfferId: "creator-30",
      discountPct: 30,
    });

    purchases.set("token-ravi-sub", {
      kind: "subs",
      productId: "pro",
      basePlanId: "monthly",
      offerId: "creator-30",
      state: "ACTIVE",
      startsAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
      autoRenewing: true,
      acknowledged: true,
      orderId: "GPA.9",
      linkedPurchaseToken: null,
      accountId: ravi.id,
      priceMicros: 139_000_000,
      currency: "INR",
      test: true,
      raw: {},
    });
    for (let i = 0; i < 2; i++)
      await call(
        "POST",
        "/v1/purchases",
        { kind: "subs", productId: "pro", purchaseToken: "token-ravi-sub", couponCode: "ASHA30" },
        ravi.token,
      );
    const coupon = await runtime.db.coupon.findUniqueOrThrow({
      where: { code: "ASHA30" },
      include: { redemptions: true },
    });
    expect(coupon.redemptionCount).toBe(1);
    expect(coupon.redemptions[0]!.purchaseId).not.toBeNull();
    const purchase = await runtime.db.purchase.findUniqueOrThrow({
      where: { purchaseToken: "token-ravi-sub" },
    });
    expect(purchase.couponId).toBe(coupon.id);

    // A Play install from the creator's link attributes the student too.
    const meena = await member("+919866666665");
    await call(
      "POST",
      "/v1/attribution",
      { installReferrer: "utm_source=youtube&utm_campaign=mock-week&code=asha30" },
      meena.token,
    );
    const attribution = await runtime.db.userAttribution.findUniqueOrThrow({
      where: { userId: meena.id },
    });
    expect(attribution).toMatchObject({
      creatorId: ids.creator,
      utmSource: "youtube",
      utmCampaign: "mock-week",
      inviteCode: "ASHA30",
    });

    const report = await admin<{
      creators: Array<{ id: string; stats: Record<string, number> }>;
    }>("GET", "/creators");
    expect(report.creators.find((c) => c.id === ids.creator)!.stats).toEqual({
      students: 2,
      newStudents: 2,
      redemptions: 1,
      purchases: 1,
      revenuePaise: 13900,
      sharePaise: 1390,
    });
  });

  it("limits wrong guesses", async () => {
    const sam = await member("+919866666666");
    for (let i = 0; i < 10; i++) await redeem(sam.token, `GUESS${i}`, 404);
    expect(await redeem(sam.token, "GUESS10", 429)).toEqual({ error: "TOO_MANY_TRIES" });
  });
});
