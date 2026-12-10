import type { QueryClient } from "@tanstack/react-query";
// Types only: the module itself is loaded lazily (no native module on the web).
import type * as ExpoIap from "expo-iap";
import { Platform } from "react-native";
import { create } from "zustand";

import { api, ApiError, onPaymentRequired } from "./api.ts";
import { isExpoGo } from "./expo-go.ts";
import { useProSheet } from "./pro.ts";
import { readJson, writeJson } from "./storage.ts";
import type { PlansView, PlanView } from "./types.ts";

/**
 * Google Play billing. The app never decides access itself: it hands each purchase to the
 * server, which checks it with Play, grants the plan and acknowledges it. Only then is the
 * purchase finished on the phone.
 */

/** Play billing exists only in the Android app (not the web preview, and not Expo Go, which lacks the module). */
export const storeBilling = Platform.OS === "android" && !isExpoGo;

type Iap = typeof ExpoIap;
let iapPromise: Promise<Iap> | null = null;

/** The store connection, opened on first use (loaded lazily: no native module on the web). */
function iap(): Promise<Iap> {
  iapPromise ??= import("expo-iap")
    .then(async (module) => {
      await module.initConnection();
      return module;
    })
    .catch((error: unknown) => {
      iapPromise = null;
      throw error;
    });
  return iapPromise;
}

/** What Play says a plan costs, in the student's currency, and the offer to buy it with. */
export interface StorePrice {
  /** The regular price, e.g. "₹199.00". */
  price: string;
  /** The first-period price when an offer applies (free trial: "Free"), else null. */
  introPrice: string | null;
  /** Subscriptions: the Play offer token to check out with. */
  offerToken: string | null;
}

/** A coupon the student entered that unlocks a Play offer on one plan. */
export interface AppliedCoupon {
  code: string;
  planId: string;
  playOfferId: string;
}

/**
 * Play's prices for the plans. Subscriptions use the plan's base plan, with the coupon's offer
 * (if the student entered one for that plan) or else the auto-applied (seasonal) offer.
 */
export async function storePrices(
  plans: PlanView[],
  coupon: AppliedCoupon | null = null,
): Promise<Record<string, StorePrice>> {
  if (!storeBilling || plans.length === 0) return {};
  const store = await iap();
  const subs = plans.filter((p) => p.billing === "SUBSCRIPTION");
  const passes = plans.filter((p) => p.billing === "EXAM_PASS");
  const [subProducts, passProducts] = await Promise.all([
    subs.length
      ? store.fetchProducts({ skus: [...new Set(subs.map((p) => p.playProductId))], type: "subs" })
      : [],
    passes.length
      ? store.fetchProducts({
          skus: [...new Set(passes.map((p) => p.playProductId))],
          type: "in-app",
        })
      : [],
  ]);
  const prices: Record<string, StorePrice> = {};
  for (const plan of passes) {
    const product = (passProducts ?? []).find((p) => p.id === plan.playProductId);
    if (product)
      prices[plan.id] = { price: product.displayPrice, introPrice: null, offerToken: null };
  }
  for (const plan of subs) {
    const product = (subProducts ?? []).find((p) => p.id === plan.playProductId);
    if (!product || !("subscriptionOffers" in product)) continue;
    const offers = (product.subscriptionOffers ?? []).filter(
      (o) => o.basePlanIdAndroid === plan.playBasePlanId,
    );
    const wanted = new Set(
      coupon?.planId === plan.id ? [coupon.playOfferId] : plan.offers.map((o) => o.playOfferId),
    );
    const base = offers.find((o) => o.id === plan.playBasePlanId) ?? offers[0];
    const offer = offers.find((o) => wanted.has(o.id)) ?? base;
    if (!offer || !base) continue;
    const phases = (o: typeof offer) => o.pricingPhasesAndroid?.pricingPhaseList ?? [];
    // The regular price is the base plan's; an offer's first phase is what's paid at first.
    const regular = phases(base).at(-1)?.formattedPrice ?? base.displayPrice;
    const first = phases(offer)[0]?.formattedPrice ?? offer.displayPrice;
    prices[plan.id] = {
      price: regular,
      introPrice: offer !== base && first !== regular ? first : null,
      offerToken: offer.offerTokenAndroid ?? null,
    };
  }
  return prices;
}

/** Where checkout stands, for the paywall. */
export const useCheckout = create<{
  status: "idle" | "buying" | "verifying" | "done" | "failed";
  error: string | null;
  set: (status: "idle" | "buying" | "verifying" | "done" | "failed", error?: string) => void;
}>((set) => ({
  status: "idle",
  error: null,
  set: (status, error) => set({ status, error: error ?? null }),
}));

const paperKey = (productId: string) => `purchase-paper:${productId}`;
const couponKey = (productId: string) => `purchase-coupon:${productId}`;

/** Opens Play's checkout. The result arrives through the purchase listener. */
export async function buy(
  plan: PlanView,
  price: StorePrice | undefined,
  accountId: string,
  examPaperId: string | null,
  couponCode: string | null = null,
) {
  const store = await iap();
  useCheckout.getState().set("buying");
  // A single-exam plan remembers the paper chosen, for when Play reports the purchase.
  writeJson(paperKey(plan.playProductId), examPaperId);
  // And the coupon whose offer it checks out with, so the server can count it.
  writeJson(couponKey(plan.playProductId), couponCode);
  try {
    if (plan.billing === "SUBSCRIPTION") {
      await store.requestPurchase({
        type: "subs",
        request: {
          google: {
            skus: [plan.playProductId],
            subscriptionOffers: price?.offerToken
              ? [{ sku: plan.playProductId, offerToken: price.offerToken }]
              : [],
            obfuscatedAccountId: accountId,
          },
        },
      });
    } else {
      await store.requestPurchase({
        type: "in-app",
        request: { google: { skus: [plan.playProductId], obfuscatedAccountId: accountId } },
      });
    }
  } catch (error) {
    useCheckout.getState().set("failed", error instanceof Error ? error.message : "checkout");
  }
}

type StorePurchase = Awaited<ReturnType<Iap["getAvailablePurchases"]>>[number];

/** Hands one purchase to the server, then finishes it on the phone. */
async function report(queryClient: QueryClient, purchase: StorePurchase) {
  if (purchase.purchaseState !== "purchased" || !purchase.purchaseToken) return;
  const plans =
    queryClient.getQueryData<PlansView>(["plans"]) ??
    (await queryClient.fetchQuery({
      queryKey: ["plans"],
      queryFn: () => api<PlansView>("/plans"),
    }));
  const plan = plans?.plans.find((p) => p.playProductId === purchase.productId);
  await api("/purchases", {
    method: "POST",
    body: {
      kind: plan?.billing === "EXAM_PASS" ? "inapp" : "subs",
      productId: purchase.productId,
      purchaseToken: purchase.purchaseToken,
      examPaperId: readJson<string>(paperKey(purchase.productId)),
      couponCode: readJson<string>(couponKey(purchase.productId)),
    },
  });
  const store = await iap();
  // The server has acknowledged it already; finishing clears it from the phone's queue.
  await store.finishTransaction({ purchase, isConsumable: false }).catch(() => undefined);
  writeJson(paperKey(purchase.productId), null);
  writeJson(couponKey(purchase.productId), null);
  await queryClient.invalidateQueries();
}

/**
 * Listens for Play purchases for the life of the app, and sends any that were paid but never
 * reported (the app closed during checkout, no connection). Call once at start-up.
 */
export async function startBilling(queryClient: QueryClient) {
  if (!storeBilling) return;
  const store = await iap();
  store.purchaseUpdatedListener((purchase) => {
    if (purchase.purchaseState !== "purchased") return;
    useCheckout.getState().set("verifying");
    report(queryClient, purchase)
      .then(() => useCheckout.getState().set("done"))
      .catch((error: unknown) =>
        useCheckout
          .getState()
          .set("failed", error instanceof ApiError ? error.code : "VERIFY_FAILED"),
      );
  });
  store.purchaseErrorListener((error) => {
    if (error.code === store.ErrorCode.UserCancelled) useCheckout.getState().set("idle");
    else useCheckout.getState().set("failed", error.code);
  });
  await restorePurchases(queryClient, { quiet: true });
}

/** Sends Play's purchases for this Google account to the server (also "Restore purchases"). */
export async function restorePurchases(queryClient: QueryClient, { quiet = false } = {}) {
  if (!storeBilling) return 0;
  const store = await iap();
  const purchases = await store.getAvailablePurchases();
  let restored = 0;
  for (const purchase of purchases) {
    try {
      await report(queryClient, purchase);
      restored++;
    } catch (error) {
      // Guests can't hold plans (403) and another account's purchase is refused: skip those.
      if (!quiet && !(error instanceof ApiError && error.status < 500)) throw error;
    }
  }
  return restored;
}

/** Play's own page for managing (cancelling, changing payment) subscriptions. */
export async function manageSubscriptions() {
  const store = await iap();
  await store.deepLinkToSubscriptions({});
}

// Any "needs Pro" answer from the API (daily limit reached, a mock test, a locked topic) opens
// the "This is in Pro" sheet, which explains it and offers the plans page.
onPaymentRequired((body) => useProSheet.getState().show(body));

/**
 * Where this install came from (Play's install referrer: UTM parameters and a creator's code),
 * sent once. The server keeps the first answer for each student.
 */
export async function sendAttribution() {
  if (!storeBilling || readJson<boolean>("attribution-sent")) return;
  const Application = await import("expo-application");
  const installReferrer = await Application.getInstallReferrerAsync().catch(() => null);
  await api("/attribution", { method: "POST", body: { installReferrer } });
  writeJson("attribution-sent", true);
}
