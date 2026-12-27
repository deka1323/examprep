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
    /** Creator portal origin (creators.<domain>), allowed to call /creator/v1 with cookies. */
    CREATOR_URL: optional(z.url()),
    /**
     * Base of creators' links (https://<domain>/c/CODE). Defaults to this API's URL, which
     * answers /c/<code> too.
     */
    LINK_BASE_URL: optional(z.url()),
    /**
     * Encrypts creators' bank account numbers and PAN: 32 random bytes, base64
     * (openssl rand -base64 32). Set it once and never change it. When unset, a key is derived
     * from BETTER_AUTH_SECRET (which then must never change either).
     */
    CREATOR_DATA_KEY: optional(z.string().min(40)),
    /** Parent domain for cookies shared by admin.<domain> and api.<domain>; unset in development. */
    COOKIE_DOMAIN: z.string().optional(),
    /**
     * How OTP codes are delivered. "console" logs them (development only, refused in
     * production); "disabled" turns phone sign-in off until the WhatsApp/SMS provider is added.
     */
    OTP_DELIVERY: z.enum(["console", "disabled"]).default("console"),
    /**
     * How sign-in codes reach students' email. "smtp" sends through SMTP_* (Gmail for now);
     * "console" logs them (development only, refused in production); "disabled" turns email
     * sign-in off.
     */
    EMAIL_DELIVERY: z.enum(["console", "smtp", "disabled"]).default("console"),
    /** Gmail: smtp.gmail.com, port 465, the Gmail address and a 16-letter App Password. */
    SMTP_HOST: z.string().default("smtp.gmail.com"),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
    SMTP_USER: optional(z.string().min(3)),
    SMTP_PASS: optional(z.string().min(8)),
    /** The sender shown to students, e.g. "Jagoron <yourname@gmail.com>"; defaults to SMTP_USER. */
    MAIL_FROM: optional(z.string().min(3)),
    /**
     * Development only: the origins of the app's web preview (`expo start`, `expo start --web`),
     * comma-separated, allowed to call /v1 and /api/auth from the browser. The Android app itself
     * sends no Origin. Refused in production.
     */
    DEV_APP_ORIGIN: optional(
      z
        .string()
        .transform((value) =>
          value
            .split(",")
            .map((origin) => origin.trim())
            .filter(Boolean),
        )
        .pipe(z.array(z.url()).min(1)),
    ),
    /**
     * "Continue with Google" in the app: the OAuth *web* client id (the Android app asks Google
     * for an ID token with this audience). Without it the app shows email sign-up only.
     */
    GOOGLE_CLIENT_ID: optional(z.string().regex(/\.apps\.googleusercontent\.com$/)),
    GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
    /**
     * Google Play billing. Without these, purchases answer 503 BILLING_UNAVAILABLE and the app
     * shows plans without a buy button. The service account needs "View financial data" and
     * "Manage orders and subscriptions" in Play Console; its JSON key may be base64-encoded.
     */
    PLAY_PACKAGE_NAME: optional(z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)),
    PLAY_SERVICE_ACCOUNT_JSON: optional(z.string().min(1)),
    /**
     * Lets GitHub Actions publish over-the-air app updates (openssl rand -hex 32; the same value
     * is a GitHub secret). Unset: publishing is off; updates already published are still served.
     */
    OTA_PUBLISH_TOKEN: optional(z.string().min(32)),
    /** Real-time developer notifications: the Pub/Sub push audience and signing account. */
    PLAY_RTDN_AUDIENCE: optional(z.string().min(1)),
    PLAY_RTDN_SERVICE_ACCOUNT: optional(z.email()),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_DELIVERY === "smtp") {
      for (const key of ["SMTP_USER", "SMTP_PASS"] as const) {
        if (!env[key])
          ctx.addIssue({ code: "custom", path: [key], message: "needed when EMAIL_DELIVERY=smtp" });
      }
    }
    if (env.NODE_ENV !== "production") return;
    if (env.EMAIL_DELIVERY === "console") {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_DELIVERY"],
        message: "console delivery is for development only",
      });
    }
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
