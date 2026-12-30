import { exportPKCS8, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";

import { tierOf, type Grant } from "./access.ts";
import { fromProduct, fromSubscriptionV2, googlePlay } from "./play.ts";
import { accessWindow } from "./sync.ts";

const now = new Date("2026-11-24T10:00:00Z");

describe("Play responses", () => {
  it("reads a subscriptionsv2 purchase", () => {
    const p = fromSubscriptionV2({
      subscriptionState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
      startTime: "2026-10-24T10:00:00Z",
      acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
      latestOrderId: "GPA.1",
      linkedPurchaseToken: "old",
      externalAccountIdentifiers: { obfuscatedExternalAccountId: "user-1" },
      testPurchase: {},
      lineItems: [
        {
          productId: "pro",
          expiryTime: "2026-11-01T10:00:00Z",
          offerDetails: { basePlanId: "monthly" },
        },
        {
          productId: "pro",
          expiryTime: "2026-12-01T10:00:00Z",
          autoRenewingPlan: {
            autoRenewEnabled: true,
            recurringPrice: { currencyCode: "INR", units: "199", nanos: 500000000 },
          },
          offerDetails: { basePlanId: "monthly", offerId: "diwali" },
        },
      ],
    });
    expect(p).toMatchObject({
      kind: "subs",
      productId: "pro",
      basePlanId: "monthly",
      offerId: "diwali",
      state: "IN_GRACE_PERIOD",
      autoRenewing: true,
      acknowledged: true,
      linkedPurchaseToken: "old",
      accountId: "user-1",
      priceMicros: 199_500_000,
      currency: "INR",
      test: true,
    });
    expect(p.expiresAt?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
  });

  it("reads a one-time product", () => {
    expect(
      fromProduct("exam_pass", {
        purchaseState: 0,
        acknowledgementState: 0,
        purchaseTimeMillis: "1764000000000",
        obfuscatedExternalAccountId: "user-2",
      }),
    ).toMatchObject({ state: "ACTIVE", acknowledged: false, accountId: "user-2", test: false });
    expect(fromProduct("exam_pass", { purchaseState: 1 }).state).toBe("REVOKED");
    expect(fromProduct("exam_pass", { purchaseState: 2 }).state).toBe("PENDING");
  });
});

describe("access", () => {
  const until = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString();
  const grants: Grant[] = [
    { tier: "BASIC", paperId: null, endsAt: until(10) },
    { tier: "PRO", paperId: "paper-a", endsAt: until(5) },
    { tier: "PRO", paperId: null, endsAt: until(-1) },
  ];

  it("takes the best live grant for the paper", () => {
    expect(tierOf(grants, now, "paper-a")).toBe("PRO");
    expect(tierOf(grants, now, "paper-b")).toBe("BASIC");
    expect(tierOf([], now)).toBe("FREE");
  });

  it("keeps a canceled subscription until it lapses, and nothing else", () => {
    const expiresAt = new Date(now.getTime() + 86_400_000);
    expect(accessWindow({ state: "CANCELED", startsAt: null, expiresAt }, now)).toEqual({
      startsAt: now,
      endsAt: expiresAt,
    });
    for (const state of ["ON_HOLD", "PAUSED", "EXPIRED", "PENDING", "REVOKED"] as const)
      expect(accessWindow({ state, startsAt: null, expiresAt }, now)).toBeNull();
    expect(
      accessWindow(
        { state: "ACTIVE", startsAt: null, expiresAt: new Date(now.getTime() - 1) },
        now,
      ),
    ).toBeNull();
  });
});

describe("googlePlay", () => {
  it("signs in as the service account once and calls the API", async () => {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const key = JSON.stringify({
      client_email: "billing@examprep.iam.gserviceaccount.com",
      private_key: await exportPKCS8(privateKey),
    });
    const calls: Array<{ url: string; method: string; auth?: string | null }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        auth: new Headers(init.headers).get("authorization"),
      });
      if (url.startsWith("https://oauth2.googleapis.com/token"))
        return Response.json({ access_token: "at-1", expires_in: 3600 });
      if (url.includes("/tokens/missing")) return new Response("{}", { status: 404 });
      if (url.endsWith(":acknowledge")) return new Response("", { status: 200 });
      return Response.json({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", lineItems: [] });
    }) as typeof fetch;

    const play = googlePlay("com.jagoronapp.app", Buffer.from(key).toString("base64"), fetcher);
    expect((await play.getPurchase("subs", "pro", "tok/1"))?.state).toBe("ACTIVE");
    expect(await play.getPurchase("subs", "pro", "missing")).toBeNull();
    await play.acknowledge("subs", "pro", "tok/1");

    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    expect(calls[1]).toEqual({
      url: "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.jagoronapp.app/purchases/subscriptionsv2/tokens/tok%2F1",
      method: "GET",
      auth: "Bearer at-1",
    });
    expect(calls.at(-1)?.url).toMatch(
      /purchases\/subscriptions\/pro\/tokens\/tok%2F1:acknowledge$/,
    );
  });
});
