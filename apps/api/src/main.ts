import { createDatabase } from "@examprep/db";
import type { JWTVerifyGetKey } from "jose";

import { createAdminRouter } from "./admin/routes.ts";
import { createApp } from "./app.ts";
import { playFromEnv, type PlayApi } from "./billing/play.ts";
import type { FetchKeys } from "./billing/ads.ts";
import { createEmailSender, type EmailSender } from "./mail.ts";
import { createRtdnRouter } from "./billing/rtdn.ts";
import { createLinksRouter } from "./billing/links.ts";
import { dataKey } from "./billing/secrets.ts";
import { createCreatorRouter } from "./creator/routes.ts";
import { createStudentRouter } from "./student/routes.ts";
import {
  consoleOtpSender,
  createAuth,
  disabledOtpSender,
  type GoogleIdTokens,
  type OtpSender,
} from "./auth.ts";
import type { Env } from "./env.ts";
import { createLogger } from "./logger.ts";
import { createOtaRouter } from "./ota/routes.ts";
import { releaseCache } from "./releases.ts";
import { createRedis } from "./redis.ts";

export interface RuntimeOverrides {
  /** Integration tests capture OTP codes instead of logging them. */
  otp?: OtpSender;
  /** Integration tests capture emailed codes instead of sending them. */
  email?: EmailSender;
  /** Integration tests stand in for Google's sign-in tokens. */
  google?: GoogleIdTokens;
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
    ...(overrides.google ? { google: overrides.google } : {}),
  });

  const play = overrides.play ?? playFromEnv(env);
  const key = dataKey(env);
  const linkBase = env.LINK_BASE_URL ?? env.BETTER_AUTH_URL;
  const rtdn =
    env.PLAY_PACKAGE_NAME && env.PLAY_RTDN_AUDIENCE && env.PLAY_RTDN_SERVICE_ACCOUNT
      ? {
          packageName: env.PLAY_PACKAGE_NAME,
          audience: env.PLAY_RTDN_AUDIENCE,
          serviceAccount: env.PLAY_RTDN_SERVICE_ACCOUNT,
        }
      : null;

  const releases = releaseCache(db);
  const app = createApp({
    logger,
    adminUrl: env.ADMIN_URL,
    creatorUrl: env.CREATOR_URL,
    devAppOrigin: env.DEV_APP_ORIGIN,
    authHandler: (request) => auth.handler(request),
    checks: {
      database: () => db.$queryRaw`SELECT 1`,
      redis: () => redis.ping(),
    },
    minSupportedBuild: () => releases.minSupportedBuild(),
    appMeta: (build, since) => releases.meta(build, since),
    admin: createAdminRouter({
      db,
      auth,
      redis,
      play,
      logger,
      key,
      creatorUrl: env.CREATOR_URL ?? null,
      linkBase,
      releases,
    }),
    student: createStudentRouter({ db, auth, redis, play, logger, key }),
    creator: createCreatorRouter({ db, auth, redis, logger, key, linkBase }),
    links: createLinksRouter({ db, redis, key, packageName: env.PLAY_PACKAGE_NAME }),
    ota: createOtaRouter({ db, redis, logger, publishToken: env.OTA_PUBLISH_TOKEN }),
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
