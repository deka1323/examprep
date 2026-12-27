import { createHash, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";
import { pruneOta } from "./prune.ts";
import { createOtaRouter } from "./routes.ts";

const { runtime } = createTestRuntime();
const token = "t".repeat(64);
// No copy between requests: the tests change updates and look at once.
const ota = createOtaRouter({
  db: runtime.db,
  redis: runtime.redis,
  logger: runtime.logger,
  publishToken: token,
  cacheMs: 0,
});
let cookie = "";

const hashOf = (text: string) => createHash("sha256").update(text).digest("base64url");
const publish = (method: string, path: string, body?: unknown, auth = token) =>
  ota.request(`/publish${path}`, {
    method,
    headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const upload = (text: string, hash = hashOf(text)) =>
  ota.request(`/publish/assets/${hash}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/javascript",
      "Content-Length": String(Buffer.byteLength(text)),
    },
    body: text,
  });

let clock = Date.now() - 60 * 60_000;
function release(code: string, over: { undo?: string | null; rolloutPct?: number } = {}) {
  clock += 60_000;
  const manifest = (text: string, offset: number) => ({
    id: randomUUID(),
    createdAt: new Date(clock + offset).toISOString(),
    runtimeVersion: "rt1",
    launchAsset: {
      hash: hashOf(text),
      key: "k",
      contentType: "application/javascript",
      url: `https://api.example.test/updates/assets/${hashOf(text)}`,
    },
    assets: [],
    metadata: {},
    extra: {},
  });
  const signed = (value: unknown) => ({ body: JSON.stringify(value), signature: 'sig="abc"' });
  const update = manifest(code, 0);
  return {
    id: update.id,
    body: {
      message: `Change ${code.slice(0, 5)}`,
      gitSha: null,
      rolloutPct: over.rolloutPct ?? 0,
      update: signed(update),
      undo: over.undo ? signed(manifest(over.undo, 1000)) : null,
      embedded: signed({
        type: "rollBackToEmbedded",
        parameters: { commitTime: new Date(clock + 2000).toISOString() },
      }),
    },
  };
}

/** What a phone is told: the code it should run, "embedded", or null for "nothing new". */
async function ask(headers: Record<string, string> = {}) {
  const res = await ota.request("/", {
    headers: {
      "expo-protocol-version": "1",
      "expo-platform": "android",
      "expo-runtime-version": "rt1",
      "eas-client-id": randomUUID(),
      ...headers,
    },
  });
  expect(res.headers.get("expo-protocol-version")).toBe("1");
  if (res.status === 204) return null;
  expect(res.status).toBe(200);
  const form = await res.text();
  expect(form).toContain('expo-signature: sig="abc"');
  if (form.includes('name="directive"')) return "embedded";
  return form.match(/assets\/([\w-]{43})/)![1];
}
const change = async (id: string, body: unknown) =>
  (await jsonRequest(runtime, "POST", `/admin/v1/ota-updates/${id}`, body, cookie)).status;

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, audit_logs, ota_updates, ota_runtimes, ota_assets RESTART IDENTITY CASCADE",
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

const one = `one ${"x".repeat(5000)}`;
const two = `two ${"y".repeat(5000)}`;
const three = `three ${"z".repeat(5000)}`;

describe("over-the-air updates", () => {
  it("only publishes with the token, for a build that exists, with every file", async () => {
    expect((await publish("GET", "/runtimes/rt1", undefined, "wrong")).status).toBe(401);
    expect((await runtime.app.request("/updates/publish/runtimes/rt1")).status).toBe(503);
    expect((await publish("GET", "/runtimes/rt1")).status).toBe(404);
    const first = release(one);
    expect(await (await publish("POST", "/updates", first.body)).json()).toMatchObject({
      error: "UNKNOWN_RUNTIME",
    });
    const build = { runtimeVersion: "rt1", appVersion: "1.0.0", build: 7 };
    expect((await publish("POST", "/runtimes", build)).status).toBe(200);
    expect(await (await publish("POST", "/updates", first.body)).json()).toMatchObject({
      error: "MISSING_ASSETS",
    });
    expect((await upload(one, hashOf(two))).status).toBe(422);
    const hashes = [one, two, three].map(hashOf);
    expect((await upload(one)).status).toBe(200);
    expect(await (await publish("POST", "/assets/missing", { hashes })).json()).toEqual({
      missing: hashes.slice(1),
    });
    expect((await upload(two)).status).toBe(200);
    expect((await upload(three)).status).toBe(200);
  });

  it("serves files whole or compressed, to keep for good", async () => {
    const path = `/assets/${hashOf(one)}`;
    const plain = await ota.request(path);
    expect(await plain.text()).toBe(one);
    expect(plain.headers.get("cache-control")).toContain("immutable");
    const packed = await ota.request(path, { headers: { "accept-encoding": "br,gzip" } });
    expect(packed.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await packed.arrayBuffer())).toString()).toBe(one);
    expect((await ota.request(`/assets/${hashOf("nothing")}`)).status).toBe(404);
  });

  it("rolls out, replaces and takes back updates", async () => {
    const first = release(one);
    expect((await publish("POST", "/updates", first.body)).status).toBe(201);
    expect(await ask()).toBeNull();
    expect(await change(first.id, { action: "rollout", rolloutPct: 100 })).toBe(200);
    expect(await ask()).toBe(hashOf(one));
    expect(await ask({ "expo-current-update-id": first.id })).toBeNull();
    expect(await ask({ "expo-runtime-version": "rt2" })).toBeNull();
    expect(await change(first.id, { action: "rollout", rolloutPct: 50 })).toBe(409);

    // The way back must lead to what is live.
    expect(
      await (await publish("POST", "/updates", release(two, { undo: null }).body)).json(),
    ).toMatchObject({ error: "STALE_UNDO" });
    const second = release(two, { undo: one });
    expect((await publish("POST", "/updates", second.body)).status).toBe(201);
    expect(await ask()).toBe(hashOf(one));
    expect(await change(first.id, { action: "rollback" })).toBe(409);
    expect(await change(second.id, { action: "rollout", rolloutPct: 100 })).toBe(200);
    expect(await ask()).toBe(hashOf(two));
    expect(await ask({ "expo-recent-failed-update-ids": `"${second.id}"` })).toBe(hashOf(one));

    expect(await change(second.id, { action: "rollback" })).toBe(200);
    expect(await ask({ "expo-current-update-id": second.id })).toBe(hashOf(one));
    expect(await change(second.id, { action: "rollout", rolloutPct: 100 })).toBe(409);
    const { live } = (await (await publish("GET", "/runtimes/rt1")).json()) as {
      live: { launchAsset: { hash: string } };
    };
    expect(live.launchAsset.hash).toBe(hashOf(one));

    expect(await change(second.id, { action: "embedded" })).toBe(200);
    expect(await ask()).toBe("embedded");
    const third = release(three, { rolloutPct: 100 });
    expect((await publish("POST", "/updates", third.body)).status).toBe(201);
    expect(await ask()).toBe(hashOf(three));

    const list = (await (
      await jsonRequest(runtime, "GET", "/admin/v1/ota-updates", undefined, cookie)
    ).json()) as { updates: Array<Record<string, unknown>> };
    expect(list.updates.map((u) => [u.id, u.status, u.isNewest, u.phones, u.failedPhones])).toEqual(
      [
        [third.id, "ACTIVE", true, 0, 0],
        [second.id, "EMBEDDED", false, 1, 1],
        [first.id, "ACTIVE", false, 1, 0],
      ],
    );
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/ota-updates/${third.id}`, {})).status,
    ).toBe(401);
  });

  it("clears out files no update needs", async () => {
    await upload("left over from a failed publish");
    await runtime.db.$executeRaw`UPDATE ota_assets SET created_at = now() - interval '2 days'`;
    expect(await pruneOta(runtime.db)).toEqual({ updates: 0, files: 1 });
  });
});
