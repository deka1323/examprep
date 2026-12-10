import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

const { runtime, emailCodes } = createTestRuntime();

type Me = { id: string; stats: { totalAnswered: number } };

async function request(method: string, path: string, body: unknown, token?: string) {
  return runtime.app.request(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function guest() {
  return (await request("POST", "/api/auth/sign-in/anonymous", {})).headers.get("set-auth-token")!;
}

/** Email sign-up from a guest session: the code is emailed, then entered. */
async function signUp(email: string, from?: string) {
  const anon = from ?? (await guest());
  const sent = await request(
    "POST",
    "/api/auth/email-otp/send-verification-otp",
    { email, type: "sign-in" },
    anon,
  );
  expect(sent.status).toBe(200);
  const res = await request(
    "POST",
    "/api/auth/sign-in/email-otp",
    { email, otp: emailCodes.get(email) },
    anon,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return res.headers.get("set-auth-token")!;
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe("TRUNCATE users, plans RESTART IDENTITY CASCADE");
});

afterAll(async () => {
  await runtime.close();
});

describe("sign-up with email and mobile number", () => {
  it("emails a code, keeps the guest's progress, and saves the number", async () => {
    const anon = await guest();
    const before = (await (await request("GET", "/v1/me", undefined, anon)).json()) as Me;
    await runtime.db.userStats.create({ data: { userId: before.id, totalAnswered: 7 } });

    const token = await signUp("asha@example.com", anon);
    const me = (await (await request("GET", "/v1/me", undefined, token)).json()) as Me;
    expect(me).toMatchObject({ isAnonymous: false, email: "asha@example.com", phoneNumber: null });
    // What the guest did moved to the new account.
    expect(me.stats.totalAnswered).toBe(7);

    const phone = await request("PUT", "/v1/me/phone", { phoneNumber: "+919876543210" }, token);
    expect(await phone.json()).toEqual({
      phoneNumber: "+919876543210",
      phoneNumberVerified: false,
    });
    // A wrong format, and another account's number, are refused.
    expect((await request("PUT", "/v1/me/phone", { phoneNumber: "98765" }, token)).status).toBe(
      400,
    );
    const other = await signUp("bina@example.com");
    expect(
      (await request("PUT", "/v1/me/phone", { phoneNumber: "+919876543210" }, other)).status,
    ).toBe(409);

    // Signing in again on another phone reaches the same account.
    const again = await signUp("asha@example.com");
    expect(((await (await request("GET", "/v1/me", undefined, again)).json()) as Me).id).toBe(
      me.id,
    );
  });

  it("never signs a staff account in with an emailed code", async () => {
    await runtime.db.user.create({
      data: { email: "owner@example.com", name: "Owner", kind: "STAFF", emailVerified: true },
    });
    const anon = await guest();
    await request(
      "POST",
      "/api/auth/email-otp/send-verification-otp",
      { email: "owner@example.com", type: "sign-in" },
      anon,
    );
    expect(emailCodes.has("owner@example.com")).toBe(false);
    const res = await request(
      "POST",
      "/api/auth/sign-in/email-otp",
      { email: "owner@example.com", otp: "123456" },
      anon,
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("set-auth-token")).toBeNull();
  });

  it("refuses placeholder addresses", async () => {
    const res = await request(
      "POST",
      "/api/auth/email-otp/send-verification-otp",
      { email: "919876543210@phone.invalid", type: "sign-in" },
      await guest(),
    );
    expect(res.status).toBe(400);
  });
});

describe("deleting the account", () => {
  it("removes the student and their sessions, and keeps purchase records unlinked", async () => {
    const token = await signUp("chandan@example.com");
    const me = (await (await request("GET", "/v1/me", undefined, token)).json()) as Me;
    const plan = await runtime.db.plan.create({
      data: {
        code: "pro-test",
        nameEn: "Pro",
        tier: "PRO",
        scope: "ALL_EXAMS",
        billing: "EXAM_PASS",
        playProductId: "pro_pass",
        displayPricePaise: 14900,
        features: [],
      },
    });
    const purchase = await runtime.db.purchase.create({
      data: {
        userId: me.id,
        planId: plan.id,
        purchaseToken: "token-chandan",
        orderId: "GPA.0000-1111",
        state: "ACTIVE",
      },
    });

    // It needs the typed confirmation.
    expect((await request("DELETE", "/v1/me", {}, token)).status).toBe(400);
    expect((await request("DELETE", "/v1/me", { confirm: "DELETE" }, token)).status).toBe(204);

    expect(await runtime.db.user.findUnique({ where: { id: me.id } })).toBeNull();
    expect(await runtime.db.userStats.findUnique({ where: { userId: me.id } })).toBeNull();
    const kept = await runtime.db.purchase.findUniqueOrThrow({ where: { id: purchase.id } });
    expect(kept).toMatchObject({ userId: null, orderId: "GPA.0000-1111" });
    // The old session no longer works.
    expect((await request("GET", "/v1/me", undefined, token)).status).toBe(401);
  });
});
