import { describe, expect, it } from "vitest";
import { z } from "zod";

import { EnvironmentError, loadEnv } from "./env.ts";

const schema = z.object({
  DATABASE_URL: z.url(),
  PORT: z.coerce.number().int().default(3000),
});

describe("loadEnv", () => {
  it("returns parsed values with defaults", () => {
    const env = loadEnv(schema, { DATABASE_URL: "postgresql://a:b@localhost/db" });
    expect(env.PORT).toBe(3000);
  });

  it("lists every problem at once", () => {
    try {
      loadEnv(schema, { PORT: "abc" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvironmentError);
      expect((error as EnvironmentError).problems).toHaveLength(2);
    }
  });

  it("rejects example values in production", () => {
    expect(() =>
      loadEnv(schema, {
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://app:CHANGE_ME@db/examprep",
      }),
    ).toThrow(/still has its example value/);
  });
});
