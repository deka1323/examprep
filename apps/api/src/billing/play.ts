import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";

/**
 * Google Play Developer API: the server's only source of truth for what a student paid.
 * Purchase tokens from the app are never trusted until Play confirms them here.
 */

export type PurchaseState =
  | "PENDING"
  | "ACTIVE"
  | "IN_GRACE_PERIOD"
  | "ON_HOLD"
  | "PAUSED"
  | "CANCELED"
  | "EXPIRED"
  | "REFUNDED"
  | "REVOKED";

export type ProductKind = "subs" | "inapp";

/** A purchase as Play reports it, reduced to what billing needs. */
export interface PlayPurchase {
  kind: ProductKind;
  productId: string;
  /** Subscriptions only. */
  basePlanId: string | null;
  offerId: string | null;
  state: PurchaseState;
  startsAt: Date | null;
  /** Subscriptions: end of the paid (or grace) period. One-time products: null. */
  expiresAt: Date | null;
  autoRenewing: boolean;
  acknowledged: boolean;
  orderId: string | null;
  linkedPurchaseToken: string | null;
  /** What the app set as obfuscatedAccountId at checkout: the student's user id. */
  accountId: string | null;
  priceMicros: number | null;
  currency: string | null;
  test: boolean;
  raw: unknown;
}

/** A purchase Play reports as voided (refunded, charged back or revoked). */
export interface VoidedPurchase {
  purchaseToken: string;
  orderId: string | null;
  voidedAt: Date;
  /** Play's codes: reason 0 other, 1 remorse, 2 not received… source 0 user, 1 developer, 2 Google. */
  reason: number | null;
  source: number | null;
}

export interface PlayApi {
  /** Null when Play does not know the token (or it belongs to another app). */
  getPurchase(kind: ProductKind, productId: string, token: string): Promise<PlayPurchase | null>;
  acknowledge(kind: ProductKind, productId: string, token: string): Promise<void>;
  /** Refunds an order; with `revoke`, access ends too (Play sends a voided notification). */
  refund?(orderId: string, revoke: boolean): Promise<void>;
  /** Purchases voided since a time (the safety net for missed voided notifications). */
  listVoided?(since: Date): Promise<VoidedPurchase[]>;
}

/** Thrown when Play billing is not configured on this server. */
export class BillingUnavailable extends Error {
  constructor() {
    super("Play billing is not configured");
  }
}

export const unavailablePlay: PlayApi = {
  getPurchase: () => Promise.reject(new BillingUnavailable()),
  acknowledge: () => Promise.reject(new BillingUnavailable()),
  refund: () => Promise.reject(new BillingUnavailable()),
  listVoided: () => Promise.reject(new BillingUnavailable()),
};

const SUBSCRIPTION_STATES: Record<string, PurchaseState> = {
  SUBSCRIPTION_STATE_PENDING: "PENDING",
  SUBSCRIPTION_STATE_ACTIVE: "ACTIVE",
  SUBSCRIPTION_STATE_PAUSED: "PAUSED",
  SUBSCRIPTION_STATE_IN_GRACE_PERIOD: "IN_GRACE_PERIOD",
  SUBSCRIPTION_STATE_ON_HOLD: "ON_HOLD",
  SUBSCRIPTION_STATE_CANCELED: "CANCELED",
  SUBSCRIPTION_STATE_EXPIRED: "EXPIRED",
  SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED: "EXPIRED",
};

const date = (value: unknown) => (typeof value === "string" ? new Date(value) : null);
const millis = (value: unknown) =>
  value == null || value === "" ? null : new Date(Number(value as string));

/** purchases.subscriptionsv2.get → PlayPurchase. */
export function fromSubscriptionV2(body: Record<string, unknown>): PlayPurchase {
  const items = (body.lineItems as Array<Record<string, unknown>> | undefined) ?? [];
  // The line item that ends last is the current one.
  const item = [...items].sort(
    (a, b) => (date(b.expiryTime)?.getTime() ?? 0) - (date(a.expiryTime)?.getTime() ?? 0),
  )[0];
  const offer = (item?.offerDetails ?? {}) as Record<string, unknown>;
  const renewing = (item?.autoRenewingPlan ?? {}) as Record<string, unknown>;
  const price = (renewing.recurringPrice ?? {}) as Record<string, unknown>;
  const ids = (body.externalAccountIdentifiers ?? {}) as Record<string, unknown>;
  const units = price.units != null ? Number(price.units) : null;
  return {
    kind: "subs",
    productId: String(item?.productId ?? ""),
    basePlanId: (offer.basePlanId as string | undefined) ?? null,
    offerId: (offer.offerId as string | undefined) ?? null,
    state: SUBSCRIPTION_STATES[String(body.subscriptionState)] ?? "PENDING",
    startsAt: date(body.startTime),
    expiresAt: date(item?.expiryTime),
    autoRenewing: Boolean(renewing.autoRenewEnabled),
    acknowledged: body.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    orderId: (body.latestOrderId as string | undefined) ?? null,
    linkedPurchaseToken: (body.linkedPurchaseToken as string | undefined) ?? null,
    accountId: (ids.obfuscatedExternalAccountId as string | undefined) ?? null,
    priceMicros:
      units != null ? units * 1_000_000 + Math.round(Number(price.nanos ?? 0) / 1000) : null,
    currency: (price.currencyCode as string | undefined) ?? null,
    test: body.testPurchase != null,
    raw: body,
  };
}

/** purchases.products.get → PlayPurchase (one-time products: exam passes). */
export function fromProduct(productId: string, body: Record<string, unknown>): PlayPurchase {
  // purchaseState: 0 purchased, 1 canceled (never paid or refunded), 2 pending.
  const state: PurchaseState =
    body.purchaseState === 0 ? "ACTIVE" : body.purchaseState === 2 ? "PENDING" : "REVOKED";
  return {
    kind: "inapp",
    productId,
    basePlanId: null,
    offerId: null,
    state,
    startsAt: millis(body.purchaseTimeMillis),
    expiresAt: null,
    autoRenewing: false,
    acknowledged: body.acknowledgementState === 1,
    orderId: (body.orderId as string | undefined) ?? null,
    linkedPurchaseToken: null,
    accountId: (body.obfuscatedExternalAccountId as string | undefined) ?? null,
    priceMicros: null,
    currency: null,
    test: body.purchaseType === 0,
    raw: body,
  };
}

/**
 * purchases.productsv2 → the offer a one-time product was bought with (Play Billing 8 discount
 * offers). The v1 lookup above has no offer details.
 */
export function offerFromProductV2(body: Record<string, unknown>): string | null {
  const items = (body.productLineItem as Array<Record<string, unknown>> | undefined) ?? [];
  const details = (items[0]?.productOfferDetails ?? {}) as Record<string, unknown>;
  return typeof details.offerId === "string" && details.offerId ? details.offerId : null;
}

const serviceAccount = z.object({
  client_email: z.email(),
  private_key: z.string().min(1),
  token_uri: z.url().default("https://oauth2.googleapis.com/token"),
});

const BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";

/**
 * The real API, signed in as a service account with the "View financial data" and "Manage
 * orders and subscriptions" permissions in Play Console. `credentials` is the service account's
 * JSON key, raw or base64.
 */
export function googlePlay(
  packageName: string,
  credentials: string,
  fetcher: typeof fetch = fetch,
): PlayApi {
  const text = credentials.trim().startsWith("{")
    ? credentials
    : Buffer.from(credentials, "base64").toString("utf8");
  const account = serviceAccount.parse(JSON.parse(text));
  let token: { value: string; until: number } | null = null;

  async function accessToken() {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const key = await importPKCS8(account.private_key, "RS256");
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(account.client_email)
      .setAudience(account.token_uri)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const response = await fetcher(account.token_uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Google token request failed: ${response.status}`);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, until: Date.now() + body.expires_in * 1000 };
    return token.value;
  }

  async function call(method: "GET" | "POST", path: string) {
    const response = await fetcher(`${BASE}/${encodeURIComponent(packageName)}/${path}`, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(15_000),
    });
    return response;
  }

  return {
    async getPurchase(kind, productId, purchaseToken) {
      const t = encodeURIComponent(purchaseToken);
      const response =
        kind === "subs"
          ? await call("GET", `purchases/subscriptionsv2/tokens/${t}`)
          : await call("GET", `purchases/products/${encodeURIComponent(productId)}/tokens/${t}`);
      // 400/404/410: not a token Play knows for this app (or long expired).
      if ([400, 404, 410].includes(response.status)) return null;
      if (!response.ok) throw new Error(`Play purchase lookup failed: ${response.status}`);
      const body = (await response.json()) as Record<string, unknown>;
      if (kind === "subs") return fromSubscriptionV2(body);
      const purchase = fromProduct(productId, body);
      // The discount offer it was bought with (best effort: the purchase stands without it).
      try {
        const v2 = await call("GET", `purchases/productsv2/tokens/${t}`);
        if (v2.ok)
          purchase.offerId = offerFromProductV2((await v2.json()) as Record<string, unknown>);
      } catch {
        // Left null; the purchase is still verified by the v1 answer.
      }
      return purchase;
    },
    async acknowledge(kind, productId, purchaseToken) {
      const t = encodeURIComponent(purchaseToken);
      const p = encodeURIComponent(productId);
      const response = await call(
        "POST",
        kind === "subs"
          ? `purchases/subscriptions/${p}/tokens/${t}:acknowledge`
          : `purchases/products/${p}/tokens/${t}:acknowledge`,
      );
      // 400 with "already acknowledged" is fine: someone (the app or a retry) got there first.
      if (!response.ok && response.status !== 400)
        throw new Error(`Play acknowledge failed: ${response.status}`);
    },
    async refund(orderId, revoke) {
      const response = await call(
        "POST",
        `orders/${encodeURIComponent(orderId)}:refund${revoke ? "?revoke=true" : ""}`,
      );
      if (!response.ok) throw new Error(`Play refund failed: ${response.status}`);
    },
    async listVoided(since) {
      const out: VoidedPurchase[] = [];
      let page: string | undefined;
      do {
        const query = new URLSearchParams({
          startTime: String(since.getTime()),
          type: "1",
          maxResults: "1000",
          ...(page ? { token: page } : {}),
        });
        const response = await call("GET", `purchases/voidedpurchases?${query}`);
        if (!response.ok) throw new Error(`Play voided list failed: ${response.status}`);
        const body = (await response.json()) as {
          voidedPurchases?: Array<Record<string, unknown>>;
          tokenPagination?: { nextPageToken?: string };
        };
        for (const v of body.voidedPurchases ?? [])
          out.push({
            purchaseToken: String(v.purchaseToken),
            orderId: typeof v.orderId === "string" ? v.orderId : null,
            voidedAt: new Date(Number(v.voidedTimeMillis ?? Date.now())),
            reason: typeof v.voidedReason === "number" ? v.voidedReason : null,
            source: typeof v.voidedSource === "number" ? v.voidedSource : null,
          });
        page = body.tokenPagination?.nextPageToken;
      } while (page);
      return out;
    },
  };
}

export function playFromEnv(env: {
  PLAY_PACKAGE_NAME?: string;
  PLAY_SERVICE_ACCOUNT_JSON?: string;
}): PlayApi {
  if (!env.PLAY_PACKAGE_NAME || !env.PLAY_SERVICE_ACCOUNT_JSON) return unavailablePlay;
  return googlePlay(env.PLAY_PACKAGE_NAME, env.PLAY_SERVICE_ACCOUNT_JSON);
}
