import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readEnv } from "./env.ts";
import { createRuntime, type Runtime } from "./main.ts";
import { ensureOwner } from "./owner.ts";

const sentCodes = new Map<string, string>();
let runtime: Runtime;

beforeAll(() => {
  runtime = createRuntime(
    readEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "fatal",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6399/15",
      BETTER_AUTH_SECRET: "integration-test-secret-integration-test",
      BETTER_AUTH_URL: "http://localhost:4000",
      ADMIN_URL: "http://localhost:3000",
    }),
    { otp: { send: async (phone, code) => void sentCodes.set(phone, code) } },
  );
});

beforeEach(async () => {
  sentCodes.clear();
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, verifications, app_releases RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime?.close();
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return runtime.app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", ...headers },
    body: JSON.stringify(body),
  });
}

describe("readiness against real services", () => {
  it("reports database and redis ok", async () => {
    const res = await runtime.app.request("/ready");
    expect(await res.json()).toEqual({ status: "ok", checks: { database: "ok", redis: "ok" } });
  });
});

describe("staff authentication", () => {
  const owner = { email: "Owner@Example.test", password: "a-long-test-password", name: "Owner" };

  it("public email sign-up is disabled", async () => {
    const res = await post("/api/auth/sign-up/email", {
      email: "intruder@example.test",
      password: "a-long-test-password",
      name: "Intruder",
    });
    expect(res.ok).toBe(false);
    expect(await runtime.db.user.count()).toBe(0);
  });

  it("the seeded owner can sign in, and seeding twice is a no-op", async () => {
    expect(await ensureOwner(runtime, owner)).toBe("created");
    expect(await ensureOwner(runtime, owner)).toBe("exists");

    const res = await post("/api/auth/sign-in/email", {
      email: "owner@example.test",
      password: owner.password,
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie");
    expect(cookie).toContain("better-auth.session_token");

    const session = await runtime.app.request("/api/auth/get-session", {
      headers: { cookie: cookie ?? "" },
    });
    const body = (await session.json()) as { user: { kind: string; role: string } };
    expect(body.user.kind).toBe("STAFF");
    expect(body.user.role).toBe("admin");
  });

  it("rejects a wrong password", async () => {
    await ensureOwner(runtime, owner);
    const res = await post("/api/auth/sign-in/email", {
      email: "owner@example.test",
      password: "wrong-password-123",
    });
    expect(res.status).toBe(401);
  });
});

describe("student phone OTP", () => {
  const phone = "+919876543210";

  it("signs up a new student on first verification", async () => {
    expect((await post("/api/auth/phone-number/send-otp", { phoneNumber: phone })).status).toBe(
      200,
    );
    const code = sentCodes.get(phone);
    expect(code).toMatch(/^\d{6}$/);

    const res = await post("/api/auth/phone-number/verify", { phoneNumber: phone, code });
    expect(res.status).toBe(200);

    const user = await runtime.db.user.findUniqueOrThrow({ where: { phoneNumber: phone } });
    expect(user.kind).toBe("STUDENT");
    expect(user.phoneNumberVerified).toBe(true);
    expect(user.email).toBe("919876543210@phone.invalid");
    // Ids come from Postgres (UUIDv7: version nibble 7).
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it("rejects a wrong code", async () => {
    await post("/api/auth/phone-number/send-otp", { phoneNumber: phone });
    const res = await post("/api/auth/phone-number/verify", { phoneNumber: phone, code: "000000" });
    expect(res.ok).toBe(false);
    expect(await runtime.db.user.count()).toBe(0);
  });

  it("rejects numbers that are not Indian mobiles", async () => {
    const res = await post("/api/auth/phone-number/send-otp", { phoneNumber: "+15551234567" });
    expect(res.ok).toBe(false);
    expect(sentCodes.size).toBe(0);
  });
});

describe("minimum app version from app_releases", () => {
  it("blocks builds below the latest release's minimum", async () => {
    await runtime.db.appRelease.create({
      data: { build: 12, version: "1.2.0", minSupportedBuild: 10 },
    });
    // First /v1 request of this runtime, so the cached minimum is read from the table now.
    const old = await runtime.app.request("/v1/meta", { headers: { "X-App-Build": "9" } });
    expect(old.status).toBe(426);
    const current = await runtime.app.request("/v1/meta", { headers: { "X-App-Build": "12" } });
    expect(current.status).toBe(200);
  });
});
