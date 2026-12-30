import { pino } from "pino";
import { describe, expect, it } from "vitest";

import { createApp, type AppDeps } from "./app.ts";

function app(overrides: Partial<AppDeps> = {}) {
  return createApp({
    logger: pino({ level: "silent" }),
    adminUrl: "http://admin.test",
    authHandler: async () => new Response("auth"),
    checks: { database: async () => 1 },
    minSupportedBuild: async () => 30,
    ...overrides,
  });
}

describe("health and readiness", () => {
  it("/health never touches dependencies", async () => {
    const res = await app({
      checks: { database: () => Promise.reject(new Error("down")) },
    }).request("/health");
    expect(res.status).toBe(200);
  });

  it("/ready reports each check and fails with 503 when one fails", async () => {
    const res = await app({
      checks: { database: async () => 1, redis: () => Promise.reject(new Error("down")) },
    }).request("/ready");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "fail", checks: { database: "ok", redis: "fail" } });
  });
});

describe("minimum app version gate", () => {
  it("rejects builds below the minimum with 426", async () => {
    const res = await app().request("/v1/meta", { headers: { "X-App-Build": "29" } });
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ error: "UPGRADE_REQUIRED", minSupportedBuild: 30 });
  });

  it("lets supported builds and requests without the header through", async () => {
    expect((await app().request("/v1/meta", { headers: { "X-App-Build": "30" } })).status).toBe(
      200,
    );
    expect((await app().request("/v1/meta")).status).toBe(200);
  });

  it("rejects a malformed build number", async () => {
    const res = await app().request("/v1/meta", { headers: { "X-App-Build": "abc" } });
    expect(res.status).toBe(426);
  });
});

describe("/v1/meta", () => {
  it("passes the asking build and the last build seen to the release notes", async () => {
    const calls: Array<[number | null, number | null]> = [];
    const appMeta = async (build: number | null, since: number | null) => {
      calls.push([build, since]);
      return { minSupportedBuild: 30, latest: { build: 31, version: "1.3.1" }, whatsNew: [] };
    };
    const res = await app({ appMeta }).request("/v1/meta?since=29", {
      headers: { "X-App-Build": "31" },
    });
    expect(await res.json()).toEqual({
      minSupportedBuild: 30,
      latest: { build: 31, version: "1.3.1" },
      whatsNew: [],
    });
    await app({ appMeta }).request("/v1/meta?since=nope");
    expect(calls).toEqual([
      [31, 29],
      [null, null],
    ]);
  });
});

describe("errors", () => {
  it("returns JSON 404s", async () => {
    const res = await app().request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "NOT_FOUND" });
  });

  it("hides internal errors behind a request id", async () => {
    const res = await app({
      minSupportedBuild: () => Promise.reject(new Error("secret detail")),
    }).request("/v1/meta");
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body.error).toBe("INTERNAL");
    expect(body.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("secret detail");
  });
});

describe("legal pages", () => {
  it("serves each policy as a public web page", async () => {
    const res = await app().request("/legal/privacy");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain("<h1>Privacy Policy</h1>");
    expect(html).toContain('href="/legal/refund"');
    expect((await app().request("/legal/delete-account")).status).toBe(200);
    expect((await app().request("/legal")).status).toBe(302);
    expect((await app().request("/legal/constructor")).status).toBe(404);
  });
});
