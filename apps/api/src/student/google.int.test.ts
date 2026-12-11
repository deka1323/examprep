import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

/** Stand-in Google tokens: "google:<account id>:<email>". Anything else is not valid. */
const google = {
  verify: async (token: string) => token.startsWith("google:"),
  user: async (token: string) => {
    const [, id, email] = token.split(":");
    return id && email ? { id, email, name: "Student" } : null;
  },
};

const { runtime, emailCodes } = createTestRuntime({
  env: { GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com" },
  overrides: { google },
});

type Me = {
  id: string;
  isAnonymous: boolean;
  email: string | null;
  stats: { totalAnswered: number };
};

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

async function me(token: string) {
  return (await (await request("GET", "/v1/me", undefined, token)).json()) as Me;
}

/** What the app sends after the student picks a Google account. */
function withGoogle(idToken: string, from: string) {
  return request(
    "POST",
    "/api/auth/sign-in/social",
    { provider: "google", idToken: { token: idToken } },
    from,
  );
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe("TRUNCATE users RESTART IDENTITY CASCADE");
});

afterAll(async () => {
  await runtime.close();
});

describe("Continue with Google", () => {
  it("creates the account and keeps the guest's progress", async () => {
    const anon = await guest();
    await runtime.db.userStats.create({ data: { userId: (await me(anon)).id, totalAnswered: 5 } });

    const res = await withGoogle("google:111:asha@gmail.com", anon);
    expect(res.status, await res.clone().text()).toBe(200);
    const account = await me(res.headers.get("set-auth-token")!);
    expect(account).toMatchObject({ isAnonymous: false, email: "asha@gmail.com" });
    expect(account.stats.totalAnswered).toBe(5);

    // The next sign-in, on any phone, reaches the same account.
    const again = await withGoogle("google:111:asha@gmail.com", await guest());
    expect((await me(again.headers.get("set-auth-token")!)).id).toBe(account.id);
  });

  it("reaches the account made earlier with an emailed code", async () => {
    const anon = await guest();
    await request(
      "POST",
      "/api/auth/email-otp/send-verification-otp",
      { email: "bina@gmail.com", type: "sign-in" },
      anon,
    );
    const viaEmail = await request(
      "POST",
      "/api/auth/sign-in/email-otp",
      { email: "bina@gmail.com", otp: emailCodes.get("bina@gmail.com") },
      anon,
    );
    const first = await me(viaEmail.headers.get("set-auth-token")!);

    const res = await withGoogle("google:222:bina@gmail.com", await guest());
    expect(res.status).toBe(200);
    expect((await me(res.headers.get("set-auth-token")!)).id).toBe(first.id);
  });

  it("never signs a staff account in", async () => {
    await runtime.db.user.create({
      data: { email: "owner@gmail.com", name: "Owner", kind: "STAFF", emailVerified: true },
    });
    const res = await withGoogle("google:333:owner@gmail.com", await guest());
    expect(res.status).not.toBe(200);
    expect(res.headers.get("set-auth-token")).toBeNull();
    expect(
      await runtime.db.account.count({ where: { providerId: "google", accountId: "333" } }),
    ).toBe(0);
  });

  it("refuses a token Google didn't sign", async () => {
    const res = await withGoogle("forged-token", await guest());
    expect(res.status).toBe(401);
  });
});
