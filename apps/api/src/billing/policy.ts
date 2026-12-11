import type { Database } from "@examprep/db";
import { z } from "zod";

import type { Redis } from "../redis.ts";

/**
 * The rules for discounts and creator credit, edited in admin (Offers → Rules and Creators →
 * Rules) and stored in app_config under "referrals".
 */

const payFor = z.object({ signup: z.boolean(), pro: z.boolean() }).strict();

export const referralPolicy = z
  .object({
    discounts: z
      .object({
        /**
         * A creator's discount together with an offer (a sale or an offer code): true adds them
         * up (to the cap, and only if Play has an offer at that combined price); false gives the
         * student whichever single price is lowest.
         */
        stackCreatorWithOffer: z.boolean(),
        /** An offer code together with a running sale (same rule as above). */
        stackCodeWithSale: z.boolean(),
        /** Combined discounts never go above this share of the regular price. */
        maxDiscountPct: z.number().int().min(0).max(100),
        /** How many different offer codes one account may ever use. */
        offerCodesPerAccount: z.number().int().min(1).max(20),
        /** A creator's discount is for a student's first purchase only. */
        creatorDiscountFirstPurchaseOnly: z.boolean(),
        /**
         * Whether a student credited to one creator may switch by typing another creator's code
         * (only before their first purchase). Off: the first confirmed creator is final.
         */
        creatorCodeSwitchable: z.boolean(),
      })
      .strict(),
    creators: z
      .object({
        /** A signup counts when the student used the app within this many days of signing up. */
        signupQualifyDays: z.number().int().min(1).max(60),
        /** A Pro earning waits this long (refunds) before it can be paid. */
        proHoldDays: z.number().int().min(0).max(90),
        /** Payouts below this are carried to the next month. */
        minPayoutPaise: z.number().int().min(0).max(10_000_000),
        /** A link tap credits an install on the same network within this many hours. */
        clickMatchHours: z.number().int().min(1).max(168),
        /** What the weaker kinds of credit are paid for (links, codes and staff always pay). */
        pay: z.object({ SELF_REPORT: payFor, CLICK_MATCH: payFor }).strict(),
      })
      .strict(),
  })
  .strict();

export type ReferralPolicy = z.infer<typeof referralPolicy>;

export const DEFAULT_POLICY: ReferralPolicy = {
  discounts: {
    stackCreatorWithOffer: false,
    stackCodeWithSale: false,
    maxDiscountPct: 50,
    offerCodesPerAccount: 3,
    creatorDiscountFirstPurchaseOnly: true,
    creatorCodeSwitchable: false,
  },
  creators: {
    signupQualifyDays: 7,
    proHoldDays: 14,
    minPayoutPaise: 50_000,
    clickMatchHours: 72,
    pay: {
      SELF_REPORT: { signup: false, pro: true },
      CLICK_MATCH: { signup: false, pro: false },
    },
  },
};

/** A stored policy with missing (or newer) fields filled from the defaults. */
export function policyWithDefaults(value: unknown): ReferralPolicy {
  const stored = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const section = <K extends keyof ReferralPolicy>(key: K) => {
    const own = stored[key];
    return own && typeof own === "object" ? (own as Record<string, unknown>) : {};
  };
  const creators = section("creators");
  const pay = (creators.pay && typeof creators.pay === "object" ? creators.pay : {}) as Record<
    string,
    unknown
  >;
  const merged = {
    discounts: { ...DEFAULT_POLICY.discounts, ...section("discounts") },
    creators: {
      ...DEFAULT_POLICY.creators,
      ...creators,
      pay: {
        SELF_REPORT: {
          ...DEFAULT_POLICY.creators.pay.SELF_REPORT,
          ...(pay.SELF_REPORT as object | undefined),
        },
        CLICK_MATCH: {
          ...DEFAULT_POLICY.creators.pay.CLICK_MATCH,
          ...(pay.CLICK_MATCH as object | undefined),
        },
      },
    },
  };
  const parsed = referralPolicy.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_POLICY;
}

export const POLICY_KEY = "referrals";
const POLICY_CACHE = "config:referrals";

/** The rules in force (cached for a minute). */
export async function readPolicy(db: Database, redis: Redis): Promise<ReferralPolicy> {
  const cached = await redis.get(POLICY_CACHE).catch(() => null);
  if (cached) return JSON.parse(cached) as ReferralPolicy;
  const row = await db.appConfig.findUnique({ where: { key: POLICY_KEY } });
  const value = policyWithDefaults(row?.value);
  await redis.set(POLICY_CACHE, JSON.stringify(value), "EX", 60).catch(() => undefined);
  return value;
}

export async function forgetPolicy(redis: Redis) {
  await redis.del(POLICY_CACHE);
}

/** Whether a kind of credit earns the creator money for a signup or a Pro purchase. */
export function pays(
  policy: ReferralPolicy,
  method: "LINK" | "CODE" | "ADMIN" | "SELF_REPORT" | "CLICK_MATCH",
  kind: "signup" | "pro",
) {
  if (method === "SELF_REPORT" || method === "CLICK_MATCH")
    return policy.creators.pay[method][kind];
  return true;
}
