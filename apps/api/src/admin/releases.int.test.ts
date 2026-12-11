import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";

const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const res = await jsonRequest(runtime, method, `/admin/v1${path}`, body, cookie);
  const payload = res.status === 204 ? null : await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
};

const app = (path: string, build: number, token?: string) =>
  runtime.app.request(`/v1${path}`, {
    headers: {
      "X-App-Build": String(build),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

async function guest() {
  return (
    await runtime.app.request("/api/auth/sign-in/anonymous", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-App-Build": "12" },
      body: "{}",
    })
  ).headers.get("set-auth-token")!;
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, app_releases, feature_flags, audit_logs RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
});

afterAll(async () => {
  await runtime.close();
});

describe("app releases", () => {
  it("records releases, serves What's new and blocks builds below the minimum", async () => {
    expect(await (await app("/meta", 5)).json()).toEqual({
      minSupportedBuild: null,
      latest: null,
      whatsNew: [],
    });

    await send(
      "POST",
      "/releases",
      { build: 10, version: "1.0.0", minSupportedBuild: 12, notesEn: null, notesAs: null },
      400,
    );
    await send(
      "POST",
      "/releases",
      { build: 10, version: "1.0.0", minSupportedBuild: 1, notesEn: "", notesAs: null },
      201,
    );
    await send(
      "POST",
      "/releases",
      {
        build: 11,
        version: "1.1.0",
        minSupportedBuild: 1,
        notesEn: "Mock tests",
        notesAs: "মক টেষ্ট",
      },
      201,
    );
    await send(
      "POST",
      "/releases",
      { build: 12, version: "1.2.0", minSupportedBuild: 1, notesEn: "Revision", notesAs: null },
      201,
    );
    await send(
      "POST",
      "/releases",
      { build: 9, version: "0.9.0", minSupportedBuild: 1, notesEn: null, notesAs: null },
      409,
    );

    // A student moving from build 10 to 12 sees the notes of 11 and 12, newest first.
    const meta = await (await app("/meta?since=10", 12)).json();
    expect(meta).toMatchObject({
      minSupportedBuild: 1,
      latest: { build: 12, version: "1.2.0" },
      whatsNew: [
        { build: 12, notesEn: "Revision" },
        { build: 11, notesEn: "Mock tests", notesAs: "মক টেষ্ট" },
      ],
    });
    // Build 11 learns about 12 but sees no notes from builds it doesn't have.
    expect(await (await app("/meta?since=10", 11)).json()).toMatchObject({
      latest: { build: 12 },
      whatsNew: [{ build: 11 }],
    });

    await send("PATCH", "/releases/12", { minSupportedBuild: 11 });
    await send("PATCH", "/releases/12", { minSupportedBuild: 13 }, 400);
    expect((await app("/meta", 10)).status).toBe(426);
    expect((await app("/meta", 11)).status).toBe(200);

    const { releases } = await send<{ releases: Array<{ build: number }> }>("GET", "/releases");
    expect(releases.map((r) => r.build)).toEqual([12, 11, 10]);
    const log = await runtime.db.auditLog.findMany({ where: { entity: "app_release" } });
    expect(log.map((l) => l.action).sort()).toEqual([
      "release.create",
      "release.create",
      "release.create",
      "release.update",
    ]);
  });
});

describe("feature flags", () => {
  it("creates, targets and switches flags for the app", async () => {
    const token = await guest();
    const flags = async (build = 12) =>
      ((await (await app("/flags", build, token)).json()) as { flags: Record<string, boolean> })
        .flags;
    expect(await flags()).toEqual({});

    const rules = { rolloutPct: 100, minAppBuild: 12, audience: "ALL", userIds: [] };
    await send(
      "POST",
      "/flags",
      { key: "Mock-Tests", description: "x", enabled: true, rules },
      400,
    );
    await send(
      "POST",
      "/flags",
      { key: "mock_tests", description: "Full mock tests", enabled: false, rules },
      201,
    );
    await send(
      "POST",
      "/flags",
      { key: "mock_tests", description: "again", enabled: false, rules },
      409,
    );
    expect(await flags()).toEqual({ mock_tests: false });

    await send("PATCH", "/flags/mock_tests", { enabled: true });
    expect(await flags()).toEqual({ mock_tests: true });
    expect(await flags(11)).toEqual({ mock_tests: false });

    await send("PATCH", "/flags/mock_tests", { rules: { ...rules, audience: "PRO" } });
    expect(await flags()).toEqual({ mock_tests: false });

    await send("DELETE", "/flags/mock_tests", undefined, 204);
    expect(await flags()).toEqual({});
  });
});
