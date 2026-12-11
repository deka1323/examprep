import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";
import { runCreatorEarnings } from "./earnings.ts";
import type { PlayApi, PlayPurchase } from "./play.ts";
import { DEFAULT_POLICY } from "./policy.ts";

const purchases = new Map<string, PlayPurchase>();
const fakePlay: PlayApi = {
  getPurchase: async (_kind, _productId, token) => purchases.get(token) ?? null,
  acknowledge: async () => undefined,
};

const { runtime, sentCodes, emailCodes } = createTestRuntime({
  env: { CREATOR_URL: "http://localhost:3001", PLAY_PACKAGE_NAME: "com.example.prep" },
  overrides: { play: fakePlay },
});
const ids: Record<string, string> = {};
let staffCookie = "";
const DAY = 86_400_000;

async function admin<T>(method: string, path: string, body?: unknown, status = 200) {
  const res = await jsonRequest(runtime, method, `/admin/v1${path}`, body, staffCookie);
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

async function call<T>(
  method: string,
  path: string,
  body: unknown,
  token: string,
  status = 200,
  headers: Record<string, string> = {},
) {
  const res = await runtime.app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

/** The creator portal, with its session cookie. */
async function portal<T>(
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
  status = 200,
) {
  const res = await runtime.app.request(`/creator/v1${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3001", cookie },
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

/** A guest who reports their install, then signs up with a phone number. */
async function student(
  phone: string,
  install?: { referrer?: string; ip?: string; model?: string },
) {
  const anon = await guest();
  if (install)
    await call(
      "POST",
      "/v1/attribution",
      { installReferrer: install.referrer ?? null, deviceModel: install.model ?? null },
      anon,
      200,
      install.ip ? { "x-real-ip": install.ip } : {},
    );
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

/** Marks a student as having practised (what qualifies a signup). */
async function practise(userId: string) {
  await runtime.db.attempt.create({
    data: {
      userId,
      kind: "PRACTICE",
      clientAttemptId: crypto.randomUUID(),
      language: "EN",
      questionCount: 10,
      startedAt: new Date(),
    },
  });
}

function pass(
  token: string,
  userId: string,
  offerId: string | null,
  state: PlayPurchase["state"] = "ACTIVE",
) {
  purchases.set(token, {
    kind: "inapp",
    productId: "pro_pass",
    basePlanId: null,
    offerId,
    state,
    startsAt: new Date(),
    expiresAt: null,
    autoRenewing: false,
    acknowledged: true,
    orderId: `GPA.${token}`,
    linkedPurchaseToken: null,
    accountId: userId,
    priceMicros: null,
    currency: null,
    test: true,
    raw: {},
  });
}

const deal = async (token: string, code?: string) =>
  (
    await call<{
      plans: Array<{
        deal: { pricePaise: number; playOfferId: string | null; parts: Array<{ type: string }> };
      }>;
    }>("GET", `/v1/plans${code ? `?code=${code}` : ""}`, undefined, token)
  ).plans[0]!.deal;

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, plans, creators, coupons, app_config, audit_logs, link_clicks RESTART IDENTITY CASCADE",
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
      code: "pro-exam-pass",
      nameEn: "Pro",
      tier: "PRO",
      scope: "ALL_EXAMS",
      billing: "EXAM_PASS",
      playProductId: "pro_pass",
      displayPricePaise: 14900,
      isActive: true,
    },
    201,
  );
  ids.plan = plan.id;
  const offer = (body: Record<string, unknown>) =>
    admin<{ id: string }>("POST", `/plans/${plan.id}/offers`, body, 201);
  ids.creatorOffer = (
    await offer({
      playOfferId: "creator-119",
      kind: "CREATOR",
      labelEn: "Creator price",
      pricePaise: 11900,
    })
  ).id;
  ids.sale = (
    await offer({
      playOfferId: "bihu-129",
      kind: "SEASONAL",
      labelEn: "Bihu sale",
      pricePaise: 12900,
      isAutoApplied: true,
    })
  ).id;
  ids.combined = (
    await offer({
      playOfferId: "combo-99",
      kind: "COMBINED",
      labelEn: "Combined",
      pricePaise: 9900,
    })
  ).id;
  // An exam pass offer must give its price.
  await admin(
    "POST",
    `/plans/${plan.id}/offers`,
    { playOfferId: "x", kind: "DISCOUNT", labelEn: "No price" },
    400,
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("creators", () => {
  it("invites a creator, who onboards in the portal and gets a working account", async () => {
    const created = await admin<{
      creator: { id: string; link: string; status: string };
      inviteUrl: string;
    }>(
      "POST",
      "/creators",
      {
        name: "Asha Study Channel",
        code: "asha",
        channelUrl: "https://youtube.com/@asha",
        offerId: ids.creatorOffer,
        signupRatePaise: 500,
        proRatePaise: 3000,
        notes: null,
        email: "asha@example.test",
        phone: null,
      },
      201,
    );
    expect(created.creator).toMatchObject({
      status: "INVITED",
      link: "http://localhost:4000/c/ASHA",
    });
    ids.asha = created.creator.id;
    const token = created.inviteUrl.split("/join/")[1]!;
    expect(created.inviteUrl).toBe(`http://localhost:3001/join/${token}`);
    // A creator code can't also be an offer code, and the other way round.
    await admin(
      "POST",
      "/coupons",
      { code: "ASHA", kind: "FREE_DAYS", grantTier: "PRO", grantDays: 3 },
      409,
    );

    const invite = await portal<{
      creator: { code: string };
      rates: Record<string, number>;
      terms: { version: string };
    }>("GET", `/invite/${token}`, "");
    expect(invite.creator.code).toBe("ASHA");
    expect(invite.rates).toMatchObject({
      signupPaise: 500,
      proPaise: 3000,
      studentPricePaise: 11900,
    });

    // The creator signs in with an email code (from the portal), then completes the form.
    const sent = await runtime.app.request("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3001" },
      body: JSON.stringify({ email: "asha@example.test", type: "sign-in" }),
    });
    expect(sent.status).toBe(200);
    const signedIn = await runtime.app.request("/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3001" },
      body: JSON.stringify({
        email: "asha@example.test",
        otp: emailCodes.get("asha@example.test"),
      }),
    });
    expect(signedIn.status).toBe(200);
    const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";")[0]!;
    ids.ashaCookie = cookie;

    await portal("GET", "/me", cookie, undefined, 403);
    const form = {
      legalName: "Asha Devi Kalita",
      phone: "+919800000001",
      address: "House 1, Ward 2, Nalbari, Assam 781335",
      pan: "abcde1234f",
      channelUrl: null,
      links: [],
      payout: {
        holderName: "Asha Devi Kalita",
        accountNumber: "1234 5678 9012",
        ifsc: "sbin0001234",
        bankName: "SBI",
        upiId: null,
      },
      termsVersion: invite.terms.version,
      acceptTerms: true,
      signature: "Asha Devi",
    };
    await portal("POST", `/invite/${token}/accept`, cookie, form, 400);
    await portal("POST", `/invite/${token}/accept`, cookie, {
      ...form,
      signature: "asha devi kalita",
    });
    // The link works once.
    await portal("GET", `/invite/${token}`, "", undefined, 404);

    const me = await portal<{
      code: string;
      status: string;
      pan: string;
      bankAccounts: Array<{ account: string; status: string }>;
    }>("GET", "/me", cookie);
    expect(me).toMatchObject({ code: "ASHA", status: "ACTIVE", pan: "••••234F" });
    expect(me.bankAccounts).toEqual([
      expect.objectContaining({ account: "••••9012", status: "ACTIVE" }),
    ]);
    const user = await runtime.db.user.findUniqueOrThrow({ where: { email: "asha@example.test" } });
    expect(user.kind).toBe("CREATOR");
    // Encrypted at rest; staff can read it to pay, and that look is audited.
    const row = await runtime.db.creatorBankAccount.findFirstOrThrow({
      where: { creatorId: ids.asha },
    });
    expect(row.accountNumberEnc).not.toContain("1234");
    const payee = await admin<{ accountNumber: string; ifsc: string }>(
      "GET",
      `/creators/${ids.asha}/payee`,
    );
    expect(payee).toMatchObject({ accountNumber: "123456789012", ifsc: "SBIN0001234" });
  });

  it("credits a student who installs through the creator's link, and prices Pro for them", async () => {
    const link = await runtime.app.request("/c/asha", {
      headers: {
        "x-real-ip": "10.1.1.5",
        "user-agent": "Mozilla/5.0 (Linux; Android 13; SM-A145F Build/TP1A)",
      },
    });
    expect(link.status).toBe(302);
    expect(link.headers.get("location")).toBe(
      "https://play.google.com/store/apps/details?id=com.example.prep&referrer=utm_source%3Dcreator%26utm_medium%3Dlink%26utm_campaign%3DASHA%26code%3DASHA",
    );
    const ravi = await student("+919811111111", {
      referrer: "utm_source=creator&utm_medium=link&utm_campaign=ASHA&code=ASHA",
    });
    ids.ravi = ravi.id;
    ids.raviToken = ravi.token;
    const view = await call<{
      creator: { name: string } | null;
      method: string;
      askHeardFrom: boolean;
    }>("GET", "/v1/attribution", undefined, ravi.token);
    expect(view).toMatchObject({
      creator: { name: "Asha Study Channel" },
      method: "LINK",
      askHeardFrom: false,
    });

    // The creator's ₹119 beats the ₹129 sale; combining is off by default.
    expect(await deal(ravi.token)).toMatchObject({ pricePaise: 11900, playOfferId: "creator-119" });

    // Combining on: ₹30 + ₹20 off = ₹99, which has a combined offer in Play.
    await admin("PUT", "/referral-policy", {
      ...DEFAULT_POLICY,
      discounts: { ...DEFAULT_POLICY.discounts, stackCreatorWithOffer: true },
    });
    expect(await deal(ravi.token)).toMatchObject({ pricePaise: 9900, playOfferId: "combo-99" });
    await admin("PUT", "/referral-policy", DEFAULT_POLICY);

    // A first credit by link is final: another creator's code doesn't move the student.
    await admin(
      "POST",
      "/creators",
      { name: "Bina Classes", code: "BINA", signupRatePaise: 0, proRatePaise: 0 },
      201,
    );
    const bina = await runtime.db.creator.findUniqueOrThrow({ where: { code: "BINA" } });
    await runtime.db.creator.update({ where: { id: bina.id }, data: { status: "ACTIVE" } });
    ids.bina = bina.id;
    expect(await call("POST", "/v1/coupons/redeem", { code: "bina" }, ravi.token, 409)).toEqual({
      error: "CREATOR_LOCKED",
    });
  });

  it("credits by the onboarding answer, and a typed code beats it", async () => {
    const meena = await student("+919822222222", {
      referrer: "utm_source=google-play&utm_medium=organic",
    });
    const listed = await call<Array<{ id: string; name: string }>>(
      "GET",
      "/v1/creators",
      undefined,
      meena.token,
    );
    expect(listed.map((c) => c.name)).toEqual(["Asha Study Channel", "Bina Classes"]);
    await call(
      "PUT",
      "/v1/attribution/heard-from",
      { heardFrom: "YOUTUBE", creatorId: ids.bina },
      meena.token,
    );
    let row = await runtime.db.userAttribution.findUniqueOrThrow({ where: { userId: meena.id } });
    expect(row).toMatchObject({
      creatorId: ids.bina,
      method: "SELF_REPORT",
      heardFrom: "YOUTUBE",
      lockedAt: null,
    });

    await call("POST", "/v1/coupons/redeem", { code: "ASHA" }, meena.token);
    row = await runtime.db.userAttribution.findUniqueOrThrow({ where: { userId: meena.id } });
    expect(row).toMatchObject({ creatorId: ids.asha, method: "CODE" });
    const touches = await runtime.db.attributionTouch.findMany({
      where: { userId: meena.id },
      orderBy: { createdAt: "asc" },
    });
    expect(touches.map((t) => [t.kind, t.applied])).toEqual([
      ["INSTALL", false],
      ["SELF_REPORT", true],
      ["CODE", true],
    ]);
    ids.meena = meena.id;
  });

  it("matches a link tap to an install when Play loses the referrer", async () => {
    await runtime.app.request("/c/BINA", {
      headers: {
        "x-real-ip": "100.64.7.20",
        "user-agent": "Mozilla/5.0 (Linux; Android 12; RMX3261 Build/SP1A)",
      },
    });
    // Same mobile network (another address in it), same phone model, no referrer.
    const dev = await student("+919833333333", { ip: "100.64.7.99", model: "RMX3261" });
    const row = await runtime.db.userAttribution.findUniqueOrThrow({ where: { userId: dev.id } });
    expect(row).toMatchObject({ creatorId: ids.bina, method: "CLICK_MATCH" });
    // A different phone on that network isn't matched (the tap is used up anyway).
    const other = await student("+919844444444", { ip: "100.64.7.50", model: "SM-M135F" });
    const none = await runtime.db.userAttribution.findUniqueOrThrow({
      where: { userId: other.id },
    });
    expect(none.creatorId).toBeNull();
  });

  it("turns signups and Pro purchases into earnings, holds Pro, and takes back refunds", async () => {
    await practise(ids.ravi!);
    // Ravi buys Pro with Asha's price.
    pass("tok-ravi-pass", ids.ravi!, "creator-119");
    await call(
      "POST",
      "/v1/purchases",
      { kind: "inapp", productId: "pro_pass", purchaseToken: "tok-ravi-pass" },
      ids.raviToken!,
    );
    const purchase = await runtime.db.purchase.findUniqueOrThrow({
      where: { purchaseToken: "tok-ravi-pass" },
    });
    expect(purchase.pricePaise).toBe(11900);
    const flagged = await runtime.db.purchaseEvent.count({ where: { type: "offer_unexpected" } });
    expect(flagged).toBe(0);

    const now = new Date();
    const first = await runCreatorEarnings(runtime, now);
    expect(first).toMatchObject({ signups: 1, pros: 1 });
    let lines = await runtime.db.creatorEarning.findMany({
      where: { creatorId: ids.asha },
      orderBy: { kind: "asc" },
    });
    expect(lines.map((l) => [l.kind, l.status, l.amountPaise])).toEqual([
      ["SIGNUP", "PAYABLE", 500],
      ["PRO", "PENDING", 3000],
    ]);
    // Meena never practised: her signup doesn't qualify.
    expect(await runtime.db.creatorEarning.count({ where: { userId: ids.meena } })).toBe(0);
    // Again: nothing new.
    expect(await runCreatorEarnings(runtime, now)).toMatchObject({ signups: 0, pros: 0 });

    // Below the minimum payout (₹500): not yet, unless staff pay anyway.
    await admin(
      "POST",
      `/creators/${ids.asha}/payouts`,
      { method: "BANK", reference: "UTR0001", paidOn: "2026-12-10" },
      409,
    );
    // After the 14-day hold the Pro line is payable too.
    await runCreatorEarnings(runtime, new Date(now.getTime() + 15 * DAY));
    const payout = await admin<{ amountPaise: number; studentsCount: number; payee: string }>(
      "POST",
      `/creators/${ids.asha}/payouts`,
      { method: "BANK", reference: "UTR0002", paidOn: "2026-12-26", ignoreMinimum: true },
      201,
    );
    expect(payout).toMatchObject({ amountPaise: 3500, studentsCount: 1, payee: "SBI ••••9012" });

    // Refunded after being paid: minus ₹30 on the next payout.
    pass("tok-ravi-pass", ids.ravi!, "creator-119", "REVOKED");
    await runtime.db.purchase.update({
      where: { purchaseToken: "tok-ravi-pass" },
      data: { state: "REFUNDED" },
    });
    await runCreatorEarnings(runtime, new Date(now.getTime() + 16 * DAY));
    lines = await runtime.db.creatorEarning.findMany({ where: { creatorId: ids.asha } });
    expect(lines.find((l) => l.kind === "ADJUSTMENT")).toMatchObject({
      amountPaise: -3000,
      status: "PAYABLE",
    });

    const detail = await admin<{ totals: Record<string, number> }>("GET", `/creators/${ids.asha}`);
    expect(detail.totals).toMatchObject({
      students: 2,
      confirmed: 2,
      settledStudents: 1,
      settledPaise: 3500,
      payablePaise: -3000,
    });
  });

  it("shows the creator their own numbers, with students masked", async () => {
    const cookie = ids.ashaCookie!;
    const students = await portal<{ total: number; students: Array<Record<string, unknown>> }>(
      "GET",
      "/students",
      cookie,
    );
    expect(students.total).toBe(2);
    for (const s of students.students) {
      expect(Object.keys(s)).not.toContain("phone");
      expect(Object.keys(s)).not.toContain("name");
    }
    const payouts = await portal<Array<{ reference: string }>>("GET", "/payouts", cookie);
    expect(payouts.map((p) => p.reference)).toEqual(["UTR0002"]);
    // A bank change waits for staff.
    await portal(
      "POST",
      "/bank-accounts",
      cookie,
      {
        holderName: "Asha Devi Kalita",
        accountNumber: null,
        ifsc: null,
        bankName: null,
        upiId: "asha@okaxis",
      },
      201,
    );
    const pending = await runtime.db.creatorBankAccount.findFirstOrThrow({
      where: { creatorId: ids.asha, status: "PENDING" },
    });
    await admin("POST", `/creators/${ids.asha}/bank-accounts/${pending.id}/review`, {
      approve: true,
    });
    const active = await runtime.db.creatorBankAccount.findMany({
      where: { creatorId: ids.asha, status: "ACTIVE" },
    });
    expect(active.map((a) => a.upiId)).toEqual(["asha@okaxis"]);
    // Staff routes stay closed to creators, and the other way round.
    const res = await jsonRequest(runtime, "GET", "/admin/v1/creators", undefined, cookie);
    expect(res.status).toBe(403);
  });

  it("lets staff move a student's credit, and reports where students came from", async () => {
    await admin("PUT", `/students/${ids.meena}/creator`, {
      creatorId: ids.bina,
      note: "said so on WhatsApp",
    });
    const row = await runtime.db.userAttribution.findUniqueOrThrow({
      where: { userId: ids.meena },
    });
    expect(row).toMatchObject({ creatorId: ids.bina, method: "ADMIN" });

    const report = await admin<{
      byCredit: Array<{ key: string; signups: number }>;
      byHeardFrom: Array<{ key: string; signups: number }>;
    }>("GET", "/attribution/sources");
    const credit = Object.fromEntries(report.byCredit.map((r) => [r.key, r.signups]));
    expect(credit).toMatchObject({ LINK: 1, ADMIN: 1, CLICK_MATCH: 1, NONE: 1 });
    expect(report.byHeardFrom.find((r) => r.key === "YOUTUBE")?.signups).toBe(1);
  });
});
