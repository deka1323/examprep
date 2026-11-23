import { loadEnv } from "@examprep/shared";
import { z } from "zod";

/** Optional settings: an empty value (as Compose passes `${X:-}`) means unset. */
const optional = <S extends z.ZodType>(inner: S) =>
  z.preprocess((value) => (value === "" ? undefined : value), inner.optional());

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    /** Instance name in logs and pg_stat_activity (api-a, api-b). */
    SERVICE_INSTANCE: z.string().default("api"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, message: "must be a postgresql:// URL" }),
    DB_POOL_SIZE: z.coerce.number().int().min(1).max(50).default(10),
    REDIS_URL: z.url({ protocol: /^rediss?$/, message: "must be a redis:// URL" }),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, "must be at least 32 characters (openssl rand -base64 32)"),
    /** Public URL of this API, e.g. https://api.example.com. */
    BETTER_AUTH_URL: z.url(),
    /** Admin panel origin, allowed to call the API with cookies. */
    ADMIN_URL: z.url(),
    /** Parent domain for cookies shared by admin.<domain> and api.<domain>; unset in development. */
    COOKIE_DOMAIN: z.string().optional(),
    /**
     * How OTP codes are delivered. "console" logs them (development only, refused in
     * production); "disabled" turns phone sign-in off until the WhatsApp/SMS provider is added.
     */
    OTP_DELIVERY: z.enum(["console", "disabled"]).default("console"),
    /**
     * Development only: the origin of the app's web preview (`expo start --web`), allowed to call
     * /v1 and /api/auth from the browser. The Android app itself sends no Origin. Refused in
     * production.
     */
    DEV_APP_ORIGIN: z.url().optional(),
    /**
     * Google Play billing. Without these, purchases answer 503 BILLING_UNAVAILABLE and the app
     * shows plans without a buy button. The service account needs "View financial data" and
     * "Manage orders and subscriptions" in Play Console; its JSON key may be base64-encoded.
     */
    PLAY_PACKAGE_NAME: optional(z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)),
    PLAY_SERVICE_ACCOUNT_JSON: optional(z.string().min(1)),
    /** Real-time developer notifications: the Pub/Sub push audience and signing account. */
    PLAY_RTDN_AUDIENCE: optional(z.string().min(1)),
    PLAY_RTDN_SERVICE_ACCOUNT: optional(z.email()),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    if (env.DEV_APP_ORIGIN) {
      ctx.addIssue({
        code: "custom",
        path: ["DEV_APP_ORIGIN"],
        message: "the app web preview is for development only",
      });
    }
    if (env.OTP_DELIVERY === "console") {
      ctx.addIssue({
        code: "custom",
        path: ["OTP_DELIVERY"],
        message: "console delivery is for development only",
      });
    }
    if (!env.BETTER_AUTH_URL.startsWith("https://")) {
      ctx.addIssue({
        code: "custom",
        path: ["BETTER_AUTH_URL"],
        message: "must use https in production",
      });
    }
  });

export type Env = z.infer<typeof schema>;

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  return loadEnv(schema, source);
}
