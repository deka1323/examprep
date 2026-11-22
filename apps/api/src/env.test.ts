import { describe, expect, it } from "vitest";

import { readEnv } from "./env.ts";

const base = {
  DATABASE_URL: "postgresql://app:app@localhost:5462/examprep",
  REDIS_URL: "redis://localhost:6399",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:4000",
  ADMIN_URL: "http://localhost:3000",
};

describe("readEnv", () => {
  it("accepts a development environment", () => {
    expect(readEnv(base).PORT).toBe(4000);
  });

  it("refuses console OTP delivery and plain http in production", () => {
    expect(() => readEnv({ ...base, NODE_ENV: "production" })).toThrow(
      /OTP_DELIVERY[\s\S]*BETTER_AUTH_URL/,
    );
  });
});
