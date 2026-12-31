import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

/** Stand-in Google tokens: "google:<account id>:<email>". Anything else is not valid. */
const google = {
  verify: async (token: string) => token.startsWith("google:"),
  user: async (token: string) => {
    const [, id, email] = token.split(":");
    return id && email ? { id, email, name: "Asha Rani Das" } : null;
  },
};

const { runtime, emailCodes, welcomes } = createTestRuntime({
  env: { GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com" },
  overrides: { google },
});

type Me = {
  id: string;
  isAnonymous: boolean;
  email: string | null;
  suggestedName: string | null;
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

  it("works with the cookies Android sends back, and still refuses them from elsewhere", async () => {
    const start = await request("POST", "/api/auth/sign-in/anonymous", {});
    const cookie = start.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    expect(cookie).not.toBe("");
    const send = (path: string, body: unknown, headers: Record<string, string>) =>
      runtime.app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, ...headers },
        body: JSON.stringify(body),
      });
    const social = "/api/auth/sign-in/social";
    const body = { provider: "google", idToken: { token: "google:444:dipa@gmail.com" } };

    const app = { "X-App-Build": "1003" };
    const bearer = { Authorization: `Bearer ${start.headers.get("set-auth-token")}` };
    expect((await send(social, body, { ...app, ...bearer })).status).toBe(200);
    // After deleting the account: cookies are still there, the bearer token is not.
    expect((await send("/api/auth/sign-in/anonymous", {}, app)).status).toBe(200);

    expect((await send(social, body, {})).status).toBe(403);
    const evil = { Origin: "https://evil.example" };
    expect((await send(social, body, evil)).status).toBe(403);
    expect((await send(social, body, { ...app, ...evil })).status).toBe(403);
  });

  it("welcomes a new account once, and suggests only the first name", async () => {
    const app = { "Content-Type": "application/json", "X-App-Build": "1005" };
    const signIn = (from: string) =>
      runtime.app.request("/api/auth/sign-in/social", {
        method: "POST",
        headers: { ...app, Authorization: `Bearer ${from}` },
        body: JSON.stringify({
          provider: "google",
          idToken: { token: "google:555:rina@gmail.com" },
        }),
      });
    welcomes.clear();
    const anon = await guest();
    expect((await me(anon)).suggestedName).toBeNull();
    const first = await signIn(anon);
    expect((await me(first.headers.get("set-auth-token")!)).suggestedName).toBe("Asha");
    expect([...welcomes]).toEqual([["rina@gmail.com", "Asha"]]);

    welcomes.clear();
    expect((await signIn(await guest())).status).toBe(200);
    expect(welcomes.size).toBe(0);
  });

  it("signs out: the old session no longer works", async () => {
    const res = await withGoogle("google:666:out@gmail.com", await guest());
    const token = res.headers.get("set-auth-token")!;
    expect((await request("POST", "/api/auth/sign-out", {}, token)).status).toBe(200);
    expect((await request("GET", "/v1/me", undefined, token)).status).toBe(401);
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
