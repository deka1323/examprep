import { describe, expect, it } from "vitest";

import {
  DEFAULT_SIGNUP,
  deviceHashOf,
  isStart,
  signupRules,
  signupWithDefaults,
} from "./signup.ts";

const key = Buffer.alloc(32, 7);

describe("signupRules", () => {
  it("asks nothing in the first two days of practice", () => {
    expect(signupRules(DEFAULT_SIGNUP, 0)).toMatchObject({ ask: false, required: false });
    expect(signupRules(DEFAULT_SIGNUP, 1)).toMatchObject({ ask: false, required: false });
  });

  it("asks softly from the third day", () => {
    expect(signupRules(DEFAULT_SIGNUP, 2)).toEqual({ ask: true, required: false, daysLeft: 5 });
  });

  it("requires sign-up after seven days of practice", () => {
    expect(signupRules(DEFAULT_SIGNUP, 6).required).toBe(false);
    expect(signupRules(DEFAULT_SIGNUP, 7)).toEqual({ ask: true, required: true, daysLeft: 0 });
  });

  it("never requires it when switched off or with no limit", () => {
    expect(signupRules({ ...DEFAULT_SIGNUP, enabled: false }, 30)).toEqual({
      ask: false,
      required: false,
      daysLeft: null,
    });
    expect(signupRules({ ...DEFAULT_SIGNUP, requireAfterActiveDays: null }, 30).required).toBe(
      false,
    );
  });
});

describe("signupWithDefaults", () => {
  it("fills missing fields and ignores bad ones", () => {
    expect(signupWithDefaults({ snoozeDays: 5 })).toEqual({ ...DEFAULT_SIGNUP, snoozeDays: 5 });
    expect(signupWithDefaults({ snoozeDays: -1 })).toEqual(DEFAULT_SIGNUP);
    expect(signupWithDefaults(null)).toEqual(DEFAULT_SIGNUP);
  });
});

describe("isStart", () => {
  it("matches what starts something new", () => {
    expect(isStart("POST", "/practice")).toBe(true);
    expect(isStart("POST", "/tests/abc/start")).toBe(true);
    expect(isStart("GET", "/daily-quiz")).toBe(true);
    expect(isStart("POST", "/groups/join")).toBe(true);
  });

  it("lets answers, reading and account calls through", () => {
    expect(isStart("POST", "/attempts")).toBe(false);
    expect(isStart("POST", "/test-attempts/abc/submit")).toBe(false);
    expect(isStart("GET", "/home")).toBe(false);
    expect(isStart("GET", "/signup-status")).toBe(false);
    expect(isStart("PUT", "/me/phone")).toBe(false);
  });
});

describe("deviceHashOf", () => {
  it("hashes an Android ID the same way every time", () => {
    const a = deviceHashOf(key, "9774d56d682e549c");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(deviceHashOf(key, "9774d56d682e549c")).toBe(a);
    expect(deviceHashOf(key, "1234abcd1234abcd")).not.toBe(a);
  });

  it("ignores missing or junk ids", () => {
    expect(deviceHashOf(key, undefined)).toBeNull();
    expect(deviceHashOf(key, "")).toBeNull();
    expect(deviceHashOf(key, "0000000000000000")).toBeNull();
    expect(deviceHashOf(key, "not an id!")).toBeNull();
  });
});
