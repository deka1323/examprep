import { describe, expect, it } from "vitest";

import { bucketOf, DEFAULT_RULES, flagOn, rulesWithDefaults, type Flag } from "./flags.ts";

const user = "0193c9a8-1111-7000-8000-000000000001";
const flag = (over: Partial<Flag["rules"]> = {}, enabled = true): Flag => ({
  key: "mock_tests",
  enabled,
  rules: { ...DEFAULT_RULES, ...over },
});
const who = (over: Partial<Parameters<typeof flagOn>[1]> = {}) => ({
  userId: user,
  build: 20,
  isPro: false,
  ...over,
});

describe("feature flags", () => {
  it("is off when disabled, whatever the rules", () => {
    expect(flagOn(flag({}, false), who())).toBe(false);
    expect(flagOn(flag({ userIds: [user] }, false), who())).toBe(false);
  });

  it("is off for builds without the code, even for testers", () => {
    expect(flagOn(flag({ minAppBuild: 21 }), who())).toBe(false);
    expect(flagOn(flag({ minAppBuild: 21, userIds: [user] }), who())).toBe(false);
    expect(flagOn(flag({ minAppBuild: 20 }), who())).toBe(true);
    // No build header (development web preview): treated as the newest code.
    expect(flagOn(flag({ minAppBuild: 21 }), who({ build: null }))).toBe(true);
  });

  it("targets Pro or Basic", () => {
    expect(flagOn(flag({ audience: "PRO" }), who())).toBe(false);
    expect(flagOn(flag({ audience: "PRO" }), who({ isPro: true }))).toBe(true);
    expect(flagOn(flag({ audience: "BASIC" }), who({ isPro: true }))).toBe(false);
  });

  it("lets named testers in before the rollout", () => {
    expect(flagOn(flag({ rolloutPct: 0, audience: "PRO", userIds: [user] }), who())).toBe(true);
  });

  it("rolls out to a stable, growing share of students", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `user-${i}`);
    const share = (pct: number) =>
      ids.filter((id) => flagOn(flag({ rolloutPct: pct }), who({ userId: id })));
    const ten = share(10);
    const fifty = share(50);
    expect(ten.length / ids.length).toBeGreaterThan(0.07);
    expect(ten.length / ids.length).toBeLessThan(0.13);
    // Growing the share keeps everyone who already had it.
    expect(ten.every((id) => fifty.includes(id))).toBe(true);
    expect(share(0)).toHaveLength(0);
    expect(share(100)).toHaveLength(ids.length);
    expect(bucketOf("a", user)).toBe(bucketOf("a", user));
  });

  it("reads stored rules over the defaults and ignores bad ones", () => {
    expect(rulesWithDefaults({ rolloutPct: 20 })).toEqual({ ...DEFAULT_RULES, rolloutPct: 20 });
    expect(rulesWithDefaults({ rolloutPct: 500 })).toEqual(DEFAULT_RULES);
    expect(rulesWithDefaults(null)).toEqual(DEFAULT_RULES);
  });
});
