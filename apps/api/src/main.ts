import { createDatabase } from "@examprep/db";
import type { JWTVerifyGetKey } from "jose";

import { createAdminRouter } from "./admin/routes.ts";
import { createApp } from "./app.ts";
import { playFromEnv, type PlayApi } from "./billing/play.ts";
import type { FetchKeys } from "./billing/ads.ts";
import { createEmailSender, type EmailSender } from "./mail.ts";
import { createRtdnRouter } from "./billing/rtdn.ts";
import { createStudentRouter } from "./student/routes.ts";
import { consoleOtpSender, createAuth, disabledOtpSender, type OtpSender } from "./auth.ts";
import type { Env } from "./env.ts";
import { createLogger } from "./logger.ts";
import { cachedMinSupportedBuild } from "./min-build.ts";
import { createRedis } from "./redis.ts";

export interface RuntimeOverrides {
  /** Integration tests capture OTP codes instead of logging them. */
  otp?: OtpSender;
  /** Integration tests capture emailed codes instead of sending them. */
  email?: EmailSender;
  /** Integration tests stand in for Google Play. */
  play?: PlayApi;
  /** Integration tests sign Play notifications with their own key. */
  rtdnKeys?: JWTVerifyGetKey;
  /** Integration tests sign AdMob reward callbacks with their own key. */
  rewardKeys?: FetchKeys;
}

/** Wires the real dependencies together. Used by the server and by integration tests. */
export function createRuntime(env: Env, overrides: RuntimeOverrides = {}) {
  const logger = createLogger(env);
  const db = createDatabase({
    url: env.DATABASE_URL,
    poolSize: env.DB_POOL_SIZE,
    applicationName: env.SERVICE_INSTANCE,
  });
  const redis = createRedis(env.REDIS_URL);
  redis.on("error", (error) => logger.error({ err: error }, "redis error"));
  const auth = createAuth({
    env,
    db,
    redis,
    otp:
      overrides.otp ??
      (env.OTP_DELIVERY === "disabled" ? disabledOtpSender : consoleOtpSender(logger)),
    email: overrides.email ?? createEmailSender(env, logger),
    logger,
  });

  const play = overrides.play ?? playFromEnv(env);
  const rtdn =
    env.PLAY_PACKAGE_NAME && env.PLAY_RTDN_AUDIENCE && env.PLAY_RTDN_SERVICE_ACCOUNT
      ? {
          packageName: env.PLAY_PACKAGE_NAME,
          audience: env.PLAY_RTDN_AUDIENCE,
          serviceAccount: env.PLAY_RTDN_SERVICE_ACCOUNT,
        }
      : null;

  const app = createApp({
    logger,
    adminUrl: env.ADMIN_URL,
    devAppOrigin: env.DEV_APP_ORIGIN,
    authHandler: (request) => auth.handler(request),
    checks: {
      database: () => db.$queryRaw`SELECT 1`,
      redis: () => redis.ping(),
    },
    minSupportedBuild: cachedMinSupportedBuild(db),
    admin: createAdminRouter({ db, auth, redis, play, logger }),
    student: createStudentRouter({ db, auth, redis, play, logger }),
    billing: createRtdnRouter({
      db,
      redis,
      play,
      logger,
      config: rtdn,
      keys: overrides.rtdnKeys,
      rewardKeys: overrides.rewardKeys,
    }),
  });

  async function close() {
    await Promise.allSettled([db.$disconnect(), redis.quit()]);
  }

  return { env, logger, db, redis, auth, play, app, close };
}

export type Runtime = ReturnType<typeof createRuntime>;
