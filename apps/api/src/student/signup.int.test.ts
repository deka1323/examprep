import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import { istDate } from "./learning.ts";

const { runtime, emailCodes } = createTestRuntime();

const PHONE_A = "9774d56d682e549c";
const PHONE_B = "1234abcd1234abcd";

async function request(
  method: string,
  path: string,
  body: unknown,
  token?: string,
  device?: string,
) {
  return runtime.app.request(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(device ? { "X-Device-Id": device } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function guest(device?: string) {
  const token = (await request("POST", "/api/auth/sign-in/anonymous", {})).headers.get(
    "set-auth-token",
  )!;
  const me = (await (await request("GET", "/v1/me", undefined, token, device)).json()) as {
    id: string;
  };
  return { token, id: me.id };
}

/** Days with practice before today for a user. */
async function practisedDays(userId: string, days: number) {
  for (let i = 1; i <= days; i++) {
    const date = new Date(`${istDate(new Date(Date.now() - i * 86_400_000))}T00:00:00Z`);
    await runtime.db.dailyUsage.create({ data: { userId, date, questionsAnswered: 10 } });
  }
}

type Status = { signedUp: boolean; activeDays: number; ask: boolean; required: boolean };

async function status(token: string, device?: string) {
  return (await (
    await request("GET", "/v1/signup-status", undefined, token, device)
  ).json()) as Status;
}

beforeEach(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe("TRUNCATE users, app_config RESTART IDENTITY CASCADE");
});

afterAll(async () => {
  await runtime.close();
});

describe("sign-up asks", () => {
  it("asks nothing on the first days, then softly from the third", async () => {
    const a = await guest(PHONE_A);
    expect(await status(a.token)).toMatchObject({ ask: false, required: false, activeDays: 0 });

    await practisedDays(a.id, 2);
    await runtime.redis.flushdb();
    expect(await status(a.token)).toMatchObject({ ask: true, required: false, activeDays: 2 });
  });

  it("requires sign-up after seven days, but still saves answers", async () => {
    const a = await guest(PHONE_A);
    await practisedDays(a.id, 7);
    expect(await status(a.token)).toMatchObject({ required: true });

    const start = await request("POST", "/v1/practice", {}, a.token, PHONE_A);
    expect(start.status).toBe(403);
    expect(await start.json()).toMatchObject({ error: "SIGNUP_REQUIRED" });
    // Submitting answers isn't a start: it reaches its own validation instead.
    expect((await request("POST", "/v1/attempts", {}, a.token, PHONE_A)).status).not.toBe(403);
  });

  it("counts days across reinstalls on the same phone, not on another phone", async () => {
    const first = await guest(PHONE_A);
    await practisedDays(first.id, 7);

    const reinstall = await guest(PHONE_A);
    expect(await status(reinstall.token, PHONE_A)).toMatchObject({ required: true, activeDays: 7 });

    const otherPhone = await guest(PHONE_B);
    expect(await status(otherPhone.token, PHONE_B)).toMatchObject({
      required: false,
      activeDays: 0,
    });
  });

  it("follows the admin settings", async () => {
    const a = await guest(PHONE_A);
    await practisedDays(a.id, 7);
    await runtime.db.appConfig.create({
      data: { key: "signup", value: { requireAfterActiveDays: null }, description: "test" },
    });
    expect(await status(a.token)).toMatchObject({ required: false, ask: true });
  });

  it("is done once the guest signs up, and the phone moves to the account", async () => {
    const a = await guest(PHONE_A);
    await practisedDays(a.id, 7);
    await request("POST", "/v1/signup-prompts", { moment: "REQUIRED", action: "SHOWN" }, a.token);

    const email = "asha@example.com";
    await request(
      "POST",
      "/api/auth/email-otp/send-verification-otp",
      { email, type: "sign-in" },
      a.token,
    );
    const res = await request(
      "POST",
      "/api/auth/sign-in/email-otp",
      { email, otp: emailCodes.get(email) },
      a.token,
    );
    expect(res.status).toBe(200);
    const token = res.headers.get("set-auth-token")!;

    expect(await status(token)).toMatchObject({ signedUp: true, required: false });
    expect((await request("POST", "/v1/practice", {}, token, PHONE_A)).status).not.toBe(403);

    const account = await runtime.db.user.findUniqueOrThrow({ where: { email } });
    expect(await runtime.db.studentDevice.count({ where: { userId: account.id } })).toBe(1);
    expect(await runtime.db.signupPrompt.count({ where: { userId: account.id } })).toBe(1);
  });
});
