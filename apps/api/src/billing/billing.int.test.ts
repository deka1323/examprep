import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createLocalJWKSet } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import type { PlayApi, PlayPurchase } from "./play.ts";

// ---- A stand-in for Google Play ----------------------------------------------------------------
const purchases = new Map<string, PlayPurchase>();
const acknowledged: string[] = [];
const fakePlay: PlayApi = {
  getPurchase: async (_kind, _productId, token) => purchases.get(token) ?? null,
  acknowledge: async (_kind, _productId, token) => {
    acknowledged.push(token);
    const p = purchases.get(token);
    if (p) p.acknowledged = true;
  },
};

const DAY = 86_400_000;
function subscription(accountId: string | null, overrides: Partial<PlayPurchase> = {}) {
  return {
    kind: "subs",
    productId: "pro",
    basePlanId: "monthly",
    offerId: null,
    state: "ACTIVE",
    startsAt: new Date(),
    expiresAt: new Date(Date.now() + 30 * DAY),
    autoRenewing: true,
    acknowledged: false,
    orderId: "GPA.1234-5678",
    linkedPurchaseToken: null,
    accountId,
    priceMicros: 199_000_000,
    currency: "INR",
    test: true,
    raw: {},
    ...overrides,
  } satisfies PlayPurchase;
}

// Pub/Sub signs pushes with a Google key; the test signs with its own.
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
const PUSH_ACCOUNT = "rtdn@examprep-test.iam.gserviceaccount.com";
const AUDIENCE = "https://api.example.test/billing/play/rtdn";

const { runtime, sentCodes } = createTestRuntime({
  env: {
    PLAY_PACKAGE_NAME: "com.jagoronapp.app",
    PLAY_RTDN_AUDIENCE: AUDIENCE,
    PLAY_RTDN_SERVICE_ACCOUNT: PUSH_ACCOUNT,
  },
  overrides: { play: fakePlay, rtdnKeys: createLocalJWKSet({ keys: [jwk] }) },
});
const ids: Record<string, string> = {};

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

async function notify(note: Record<string, unknown>, options: { email?: string } = {}) {
  const jwt = await new SignJWT({ email: options.email ?? PUSH_ACCOUNT, email_verified: true })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer("https://accounts.google.com")
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  const data = Buffer.from(
    JSON.stringify({ version: "1.0", packageName: "com.jagoronapp.app", ...note }),
  ).toString("base64");
  return runtime.app.request("/billing/play/rtdn", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
    body: JSON.stringify({ message: { data, messageId: "1" }, subscription: "projects/x/subs/y" }),
  });
}

type Plan = { tier: string; grants: Array<{ tier: string; paperId: string | null }> };

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, plans, app_config, exams, recruitment_bodies RESTART IDENTITY CASCADE",
  );
  const body = await runtime.db.recruitmentBody.create({ data: { code: "SLRC", nameEn: "SLRC" } });
  const exam = await runtime.db.exam.create({
    data: {
      code: "ADRE",
      slug: "adre",
      nameEn: "ADRE",
      bodyId: body.id,
      category: "GENERAL_ADMINISTRATION",
      isActive: true,
    },
  });
  for (const name of ["Grade III", "Grade IV"]) {
    const paper = await runtime.db.examPaper.create({
      data: { examId: exam.id, code: name.replace(" ", "-"), nameEn: name, isActive: true },
    });
    ids[name] = paper.id;
  }
  await runtime.db.plan.create({
    data: {
      code: "pro-monthly",
      nameEn: "Pro monthly",
      tier: "PRO",
      scope: "ALL_EXAMS",
      billing: "SUBSCRIPTION",
      playProductId: "pro",
      playBasePlanId: "monthly",
      displayPricePaise: 19900,
      features: [],
      isActive: true,
    },
  });
  await runtime.db.plan.create({
    data: {
      code: "exam-pass",
      nameEn: "Exam pass",
      tier: "BASIC",
      scope: "SINGLE_EXAM",
      billing: "EXAM_PASS",
      playProductId: "exam_pass",
      displayPricePaise: 29900,
      features: [],
      isActive: true,
    },
  });
});

afterAll(async () => {
  await runtime.close();
});

describe("Play purchases", () => {
  it("needs a verified phone to buy", async () => {
    const anon = await guest();
    const plans = await call<{ canBuy: boolean; plans: unknown[]; current: Plan }>(
      "GET",
      "/v1/plans",
      undefined,
      anon,
    );
    expect(plans.canBuy).toBe(false);
    expect(plans.plans).toHaveLength(2);
    expect(plans.current.tier).toBe("FREE");
    await call(
      "POST",
      "/v1/purchases",
      { kind: "subs", productId: "pro", purchaseToken: "token-anon-000" },
      anon,
      403,
    );
  });

  it("verifies a subscription with Play, grants access and acknowledges it, once", async () => {
    const asha = await member("+919844444441");
    const mallika = await member("+919844444442");
    purchases.set("token-asha-sub", subscription(asha.id));

    // Someone else's purchase token is refused.
    await call(
      "POST",
      "/v1/purchases",
      { kind: "subs", productId: "pro", purchaseToken: "token-asha-sub" },
      mallika.token,
      403,
    );
    // Unknown to Play.
    await call(
      "POST",
      "/v1/purchases",
      { kind: "subs", productId: "pro", purchaseToken: "token-made-up" },
      asha.token,
      404,
    );

    for (let i = 0; i < 2; i++) {
      const result = await call<{ tier: string; state: string; plan: Plan }>(
        "POST",
        "/v1/purchases",
        { kind: "subs", productId: "pro", purchaseToken: "token-asha-sub" },
        asha.token,
      );
      expect(result).toMatchObject({ tier: "PRO", state: "ACTIVE" });
      expect(result.plan.tier).toBe("PRO");
    }
    expect(acknowledged).toEqual(["token-asha-sub"]);
    expect(await runtime.db.entitlement.count({ where: { userId: asha.id } })).toBe(1);
    const purchase = await runtime.db.purchase.findUniqueOrThrow({
      where: { purchaseToken: "token-asha-sub" },
    });
    expect(purchase).toMatchObject({ pricePaise: 19900, acknowledged: true, autoRenewing: true });

    const home = await call<{ plan: { tier: string; remaining: number | null } }>(
      "GET",
      "/v1/home",
      undefined,
      asha.token,
    );
    expect(home.plan).toMatchObject({ tier: "PRO", remaining: null });
    ids.asha = asha.token;
    ids.ashaId = asha.id;
  });

  it("follows Play's notifications: a lapse ends access, a forged push is refused", async () => {
    const forged = await notify(
      { subscriptionNotification: { purchaseToken: "token-asha-sub", subscriptionId: "pro" } },
      { email: "someone@else.test" },
    );
    expect(forged.status).toBe(401);

    purchases.set(
      "token-asha-sub",
      subscription(ids.ashaId!, {
        state: "EXPIRED",
        expiresAt: new Date(Date.now() - 1000),
        acknowledged: true,
      }),
    );
    const res = await notify({
      subscriptionNotification: {
        version: "1.0",
        notificationType: 13,
        purchaseToken: "token-asha-sub",
        subscriptionId: "pro",
      },
    });
    expect(res.status).toBe(204);
    const plan = await call<Plan>("GET", "/v1/me/plan", undefined, ids.asha!);
    expect(plan.tier).toBe("FREE");
  });

  it("learns of a purchase from a notification before the app reports it", async () => {
    const dev = await member("+919844444443");
    purchases.set("token-dev-sub", subscription(dev.id));
    const res = await notify({
      subscriptionNotification: {
        notificationType: 4,
        purchaseToken: "token-dev-sub",
        subscriptionId: "pro",
      },
    });
    expect(res.status).toBe(204);
    expect((await call<Plan>("GET", "/v1/me/plan", undefined, dev.token)).tier).toBe("PRO");

    // An upgrade replaces the old token: the old purchase stops giving access.
    purchases.set(
      "token-dev-sub-2",
      subscription(dev.id, { linkedPurchaseToken: "token-dev-sub", basePlanId: "monthly" }),
    );
    await call(
      "POST",
      "/v1/purchases",
      { kind: "subs", productId: "pro", purchaseToken: "token-dev-sub-2" },
      dev.token,
    );
    const old = await runtime.db.purchase.findUniqueOrThrow({
      where: { purchaseToken: "token-dev-sub" },
      include: { entitlements: true },
    });
    expect(old.state).toBe("EXPIRED");
    expect(old.entitlements[0]!.endsAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("sells an exam pass for the paper chosen, and a refund revokes it", async () => {
    const ravi = await member("+919844444444");
    purchases.set("token-ravi-pass", {
      ...subscription(ravi.id),
      kind: "inapp",
      productId: "exam_pass",
      basePlanId: null,
      expiresAt: null,
      autoRenewing: false,
    });
    const body = { kind: "inapp", productId: "exam_pass", purchaseToken: "token-ravi-pass" };
    await call("POST", "/v1/purchases", body, ravi.token, 422);
    const bought = await call<{ tier: string; expiresAt: string }>(
      "POST",
      "/v1/purchases",
      { ...body, examPaperId: ids["Grade III"] },
      ravi.token,
    );
    expect(bought.tier).toBe("BASIC");
    // No exam date announced: a year.
    expect(Date.parse(bought.expiresAt) - Date.now()).toBeGreaterThan(360 * DAY);

    const forPaper = (paperId: string) =>
      call<Plan>("GET", `/v1/me/plan?paperId=${paperId}`, undefined, ravi.token);
    expect((await forPaper(ids["Grade III"]!)).tier).toBe("BASIC");
    expect((await forPaper(ids["Grade IV"]!)).tier).toBe("FREE");

    const res = await notify({
      voidedPurchaseNotification: { purchaseToken: "token-ravi-pass", productType: 2 },
    });
    expect(res.status).toBe(204);
    expect((await forPaper(ids["Grade III"]!)).tier).toBe("FREE");
    const purchase = await runtime.db.purchase.findUniqueOrThrow({
      where: { purchaseToken: "token-ravi-pass" },
      include: { entitlements: true },
    });
    expect(purchase.state).toBe("REFUNDED");
    expect(purchase.entitlements[0]!.revokedAt).not.toBeNull();
  });
});

describe("tier limits", () => {
  it("stops free practice at the daily limit, but not paid", async () => {
    await runtime.db.appConfig.create({
      data: {
        key: "tiers",
        value: {
          FREE: { dailyQuestions: 5, paidTests: false, ads: true },
          BASIC: { dailyQuestions: null, paidTests: false, ads: false },
          PRO: { dailyQuestions: null, paidTests: true, ads: false },
        },
      },
    });
    await runtime.redis.del("config:tiers");
    const free = await member("+919844444445");
    const today = new Date(
      `${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    await runtime.db.dailyUsage.create({
      data: { userId: free.id, date: today, questionsAnswered: 5 },
    });
    const blocked = await call<{ error: string; limit: number }>(
      "POST",
      "/v1/practice",
      { examPaperId: ids["Grade III"], count: 10 },
      free.token,
      402,
    );
    expect(blocked).toMatchObject({ error: "DAILY_LIMIT", limit: 5 });
    await call("POST", "/v1/revision", { source: "mistakes" }, free.token, 402);

    // A staff grant lifts it (and the access cache is cleared on every change).
    await runtime.db.entitlement.create({
      data: {
        userId: free.id,
        tier: "BASIC",
        source: "STAFF_GRANT",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + DAY),
      },
    });
    await runtime.redis.del(`access:${free.id}`);
    await call("POST", "/v1/revision", { source: "mistakes" }, free.token, 200);
  });
});
