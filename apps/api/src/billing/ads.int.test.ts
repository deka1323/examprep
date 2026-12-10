import { generateKeyPairSync, sign } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

// AdMob signs reward callbacks with Google's key; the test signs with its own (ECDSA P-256).
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();

const { runtime } = createTestRuntime({
  overrides: { rewardKeys: async () => new Map([["7", pem]]) },
});

async function call<T>(method: string, path: string, body: unknown, token: string, status = 200) {
  const res = await runtime.app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = res.status === 204 ? null : await res.json();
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

/** A reward callback as AdMob sends it: the signature covers everything before it. */
function callback(userId: string, transactionId: string, { tamper = false } = {}) {
  const query =
    `ad_network=5450213213286189855&ad_unit=5224354917&custom_data=&reward_amount=5` +
    `&reward_item=questions&timestamp=${Date.now()}&transaction_id=${transactionId}&user_id=${userId}`;
  const signature = sign("sha256", Buffer.from(query), privateKey).toString("base64url");
  const sent = tamper ? query.replace("reward_amount=5", "reward_amount=500") : query;
  return runtime.app.request(`/billing/admob/reward?${sent}&signature=${signature}&key_id=7`);
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, app_config, ad_daily_stats RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("ads", () => {
  it("shows nothing until switched on, then paces Basic and rewards verified ads", async () => {
    const token = await guest();
    const me = await call<{ id: string }>("GET", "/v1/me", undefined, token);
    expect(await call("GET", "/v1/ads", undefined, token)).toEqual({ enabled: false });

    await runtime.db.appConfig.create({
      data: { key: "ads", value: { enabled: true, testMode: true } },
    });
    await runtime.redis.del("config:ads");
    const ads = await call<{
      enabled: boolean;
      units: { rewarded: string };
      placements: Record<string, boolean>;
      rewardedLeft: number;
      daily: { limit: number };
    }>("GET", "/v1/ads", undefined, token);
    expect(ads).toMatchObject({
      enabled: true,
      placements: { HOME_BANNER: true, AFTER_SET: true, REWARDED: true },
      afterSetMinGapMinutes: 10,
      sessionBreakMinutes: 45,
      rewardedLeft: 2,
      daily: { limit: 15 },
    });
    expect(ads.units.rewarded).toMatch(/^ca-app-pub-3940256099942544\//);

    // A forged or altered callback is refused; AdMob's URL check (no query) gets a 200.
    expect((await callback(me.id, "tx-1", { tamper: true })).status).toBe(403);
    expect((await runtime.app.request("/billing/admob/reward")).status).toBe(200);

    // Each verified ad adds 5 questions, once per transaction, twice a day at most.
    expect(await (await callback(me.id, "tx-1")).json()).toEqual({ result: "GRANTED" });
    expect(await (await callback(me.id, "tx-1")).json()).toEqual({ result: "DUPLICATE" });
    expect(await call("GET", "/v1/ads", undefined, token)).toMatchObject({
      rewardedLeft: 1,
      daily: { limit: 20 },
    });
    expect(await (await callback(me.id, "tx-2")).json()).toEqual({ result: "GRANTED" });
    expect(await (await callback(me.id, "tx-3")).json()).toEqual({ result: "DAILY_CAP" });

    // Pro sees no ads.
    await runtime.db.entitlement.create({
      data: {
        userId: me.id,
        tier: "PRO",
        source: "STAFF_GRANT",
        startsAt: new Date(Date.now() - 1000),
        endsAt: new Date(Date.now() + 86_400_000),
      },
    });
    await runtime.redis.del(`access:${me.id}`);
    expect(await call("GET", "/v1/ads", undefined, token)).toEqual({ enabled: false });
  });

  it("counts what the app showed, per day and placement", async () => {
    const token = await guest();
    await call(
      "POST",
      "/v1/ads/events",
      {
        events: [
          { placement: "HOME_BANNER", event: "SHOWN", n: 3 },
          { placement: "AFTER_SET", event: "CLICKED", n: 1 },
        ],
      },
      token,
      204,
    );
    await call(
      "POST",
      "/v1/ads/events",
      { events: [{ placement: "HOME_BANNER", event: "SHOWN", n: 2 }] },
      token,
      204,
    );
    const rows = await runtime.db.adDailyStat.findMany({ orderBy: { placement: "asc" } });
    expect(rows.map((r) => [r.placement, r.event, r.count, r.users])).toEqual([
      ["AFTER_SET", "CLICKED", 1, 1],
      ["HOME_BANNER", "SHOWN", 5, 1],
    ]);
    await call(
      "POST",
      "/v1/ads/events",
      { events: [{ placement: "X", event: "SHOWN", n: 1 }] },
      token,
      400,
    );
  });
});
