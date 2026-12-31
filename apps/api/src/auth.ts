import type { Database } from "@examprep/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { GoogleProfile } from "better-auth/social-providers";
import { admin, anonymous, bearer, emailOTP, phoneNumber, twoFactor } from "better-auth/plugins";

import type { Env } from "./env.ts";
import type { Logger } from "./logger.ts";
import type { EmailSender } from "./mail.ts";
import { mergeStudent } from "./student/merge.ts";
import { authStorage, type Redis } from "./redis.ts";

/** Indian mobile numbers in E.164 form: +91 followed by 10 digits starting 6–9. */
export const INDIAN_MOBILE = /^\+91[6-9]\d{9}$/;

export interface OtpSender {
  send(phoneNumber: string, code: string): Promise<void>;
}

/** Phone sign-in switched off (OTP_DELIVERY=disabled): every attempt fails clearly. */
export const disabledOtpSender: OtpSender = {
  async send() {
    throw new APIError("SERVICE_UNAVAILABLE", { message: "Phone sign-in is not available yet." });
  },
};

export function consoleOtpSender(logger: Logger): OtpSender {
  return {
    async send(phone, code) {
      // Development only (refused in production by env validation). Logged on purpose.
      logger.warn({ phone }, `DEV OTP for ${phone}: ${code}`);
    },
  };
}

interface AuthDeps {
  env: Env;
  db: Database;
  redis: Redis;
  otp: OtpSender;
  email: EmailSender;
  logger: Logger;
  /** Integration tests stand in for Google's ID-token check (real tokens need Google). */
  google?: GoogleIdTokens;
}

/** Checks a Google ID token and reads the account from it. */
export interface GoogleIdTokens {
  verify(token: string): Promise<boolean>;
  user(token: string): Promise<{ id: string; email: string; name: string; image?: string } | null>;
}

/** Addresses that can never receive mail (generated for phone-only and anonymous accounts). */
const UNDELIVERABLE = /\.invalid$/i;

/**
 * Students start anonymous on first launch (the first quiz comes before any sign-up) and sign up
 * when something needs an account: their email (a one-time code is emailed) and mobile number
 * (saved now, verified by SMS once an SMS provider is chosen). Their progress then moves to that
 * account. The app sends its session as a bearer token.
 * Staff: email + password, created by the seed or by an owner, never by public sign-up; 2FA.
 * Email codes never sign in a staff account (that would skip the password and 2FA).
 * Creators sign in to the creator portal with an email code too; their account is linked to
 * the creator profile when they finish onboarding.
 */
export function createAuth({ env, db, redis, otp, email, logger, google }: AuthDeps) {
  /** True for staff accounts, which may only sign in with a password and 2FA. */
  const isStaff = async (address: string) => {
    const user = await db.user.findUnique({
      where: { email: address.trim().toLowerCase() },
      select: { kind: true, role: true },
    });
    return Boolean(user && (user.kind === "STAFF" || user.role === "admin"));
  };
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins: [
      env.ADMIN_URL,
      ...(env.CREATOR_URL ? [env.CREATOR_URL] : []),
      ...(env.DEV_APP_ORIGIN ?? []),
    ],
    database: prismaAdapter(db, { provider: "postgresql" }),
    // "Continue with Google" from the app: it sends Google's ID token (no browser redirect).
    ...(env.GOOGLE_CLIENT_ID
      ? {
          socialProviders: {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              // Only needed for browser redirects; the app's ID tokens are checked without it.
              clientSecret: env.GOOGLE_CLIENT_SECRET ?? "",
              ...(google
                ? {
                    verifyIdToken: (token: string) => google.verify(token),
                    getUserInfo: async (tokens: { idToken?: string }) => {
                      const user = tokens.idToken ? await google.user(tokens.idToken) : null;
                      return user
                        ? {
                            // The Google account id is the profile's `sub`, not a user field.
                            user: {
                              name: user.name,
                              email: user.email,
                              image: user.image,
                              emailVerified: true,
                            },
                            data: {
                              sub: user.id,
                              email: user.email,
                              email_verified: true,
                              name: user.name,
                              picture: user.image ?? "",
                            } as GoogleProfile,
                          }
                        : null;
                    },
                  }
                : {}),
            },
          },
        }
      : {}),
    databaseHooks: {
      user: {
        create: {
          // Welcome a student who signed up in the app (it sends X-App-Build; the creator portal
          // doesn't). Not awaited: a slow or failed email must not hold up the sign-in.
          after: async (user, context) => {
            const headers = context?.request?.headers ?? context?.headers;
            if (!headers?.has("x-app-build") || UNDELIVERABLE.test(user.email)) return;
            const name = user.name.trim().split(/\s+/)[0] || null;
            void email
              .sendWelcome(user.email, name)
              .catch((error: unknown) => logger.error({ err: error }, "mail: welcome not sent"));
          },
        },
      },
      account: {
        create: {
          // Staff sign in with a password and 2FA only: never let a Google login attach to a
          // staff account (Google would skip both).
          before: async (account) => {
            if (account.providerId === "credential") return;
            const user = await db.user.findUnique({
              where: { id: account.userId },
              select: { kind: true, role: true },
            });
            if (user && (user.kind === "STAFF" || user.role === "admin")) return false;
          },
        },
      },
    },
    secondaryStorage: authStorage(redis),
    session: {
      // Sessions live in Redis for speed and in Postgres so they survive a Redis restart.
      storeSessionInDatabase: true,
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
    },
    user: {
      additionalFields: {
        kind: { type: "string", input: false, defaultValue: "STUDENT", required: false },
      },
    },
    advanced: {
      // The default, said out loud: Better Auth switches this check off by itself under test,
      // which once hid that it refused the Android app.
      disableOriginCheck: false,
      // Postgres generates UUIDv7 ids (schema default), not Better Auth.
      database: { generateId: false },
      ...(env.COOKIE_DOMAIN
        ? { crossSubDomainCookies: { enabled: true, domain: env.COOKIE_DOMAIN } }
        : {}),
    },
    rateLimit: {
      enabled: env.NODE_ENV !== "test",
      storage: "secondary-storage",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/phone-number/send-otp": { window: 60, max: 3 },
        "/email-otp/send-verification-otp": { window: 60, max: 3 },
        "/sign-in/email-otp": { window: 60, max: 5 },
        "/phone-number/verify": { window: 60, max: 5 },
        // Per IP, and Indian mobile networks put many phones behind one address (CGNAT), so
        // this only stops scripted floods.
        "/sign-in/anonymous": { window: 60, max: 30 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email-otp" && ctx.path !== "/email-otp/send-verification-otp")
          return;
        const address = String((ctx.body as { email?: unknown } | undefined)?.email ?? "");
        if (UNDELIVERABLE.test(address))
          throw new APIError("BAD_REQUEST", { message: "Enter a real email address." });
        // The same answer as a wrong code, so this doesn't reveal which emails are staff.
        if (ctx.path === "/sign-in/email-otp" && (await isStaff(address)))
          throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
      }),
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: "hashed",
        sendVerificationOTP: async ({ email: address, otp: code }) => {
          // Staff get nothing (and the request looks the same as for anyone else).
          if (await isStaff(address)) {
            logger.warn("auth: email code asked for a staff account; not sent");
            return;
          }
          await email.sendCode(address, code);
        },
      }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 5,
        phoneNumberValidator: (phone) => INDIAN_MOBILE.test(phone),
        sendOTP: async ({ phoneNumber: phone, code }) => otp.send(phone, code),
        signUpOnVerification: {
          // Better Auth needs an email; phone-only students get one that can never receive mail.
          getTempEmail: (phone) => `${phone.replace(/\D/g, "")}@phone.invalid`,
          getTempName: () => "Aspirant",
        },
      }),
      anonymous({
        emailDomainName: "anonymous.invalid",
        generateName: () => "Aspirant",
        onLinkAccount: ({ anonymousUser, newUser }) =>
          mergeStudent(db, anonymousUser.user.id, newUser.user.id),
      }),
      // The Android app keeps its session token in secure storage and sends it as a header.
      bearer(),
      twoFactor({ issuer: "Examprep" }),
      // Built-in roles: "admin" (staff owner) and "user". Finer staff permissions come from Foundry.
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
