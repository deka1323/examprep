import type { Database } from "@examprep/db";
import { Hono } from "hono";

import type { Auth } from "../auth.ts";
import type { PlayApi } from "../billing/play.ts";
import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { registerAccount } from "./account.ts";
import { registerAds } from "./ads.ts";
import type { DataKey } from "../billing/secrets.ts";
import { registerBilling } from "./billing.ts";
import { registerCatalog } from "./catalog.ts";
import type { StudentEnv } from "./context.ts";
import { registerFeed } from "./feed.ts";
import { registerFitness } from "./fitness.ts";
import { registerFlags } from "./flags.ts";
import { registerHome } from "./home.ts";
import { registerLeaderboards } from "./leaderboards.ts";
import { registerLibrary } from "./library.ts";
import { registerLive } from "./live.ts";
import { registerPractice } from "./practice.ts";
import { registerProfile } from "./profile.ts";
import { registerProgress } from "./progress.ts";
import { registerSignup, signupGate } from "./signup.ts";
import { registerSocial } from "./social.ts";
import { registerStudy } from "./study.ts";
import { registerTests } from "./tests.ts";

/**
 * The app's API, mounted under /v1 behind the minimum-build gate. Every request carries a
 * student session (anonymous until the student verifies a phone number), sent by the app as a
 * bearer token.
 */
export function createStudentRouter({
  db,
  auth,
  redis,
  play,
  logger,
  key,
}: {
  db: Database;
  auth: Auth;
  redis: Redis;
  play: PlayApi;
  logger: Logger;
  /** Hashes link-tap networks (creator attribution). */
  key: DataKey;
}) {
  const app = new Hono<StudentEnv>();

  app.use(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "UNAUTHENTICATED" }, 401);
    const user = session.user as typeof session.user & {
      kind?: string;
      banned?: boolean;
      isAnonymous?: boolean;
    };
    if (user.kind !== "STUDENT" || user.banned) return c.json({ error: "FORBIDDEN" }, 403);
    c.set("student", { id: user.id, isAnonymous: Boolean(user.isAnonymous) });
    await next();
  });
  // Notes the phone; a guest past the free days must sign up before starting anything new.
  app.use(signupGate({ db, redis, key }));

  registerProfile(app, { db });
  registerAccount(app, { db, auth, redis, logger });
  registerCatalog(app, { db });
  registerProgress(app, { db, redis });
  registerPractice(app, { db, redis });
  registerHome(app, { db, redis });
  registerFeed(app, { db, redis });
  registerFitness(app, { db });
  registerTests(app, { db, redis });
  registerLibrary(app, { db, redis });
  registerStudy(app, { db, redis });
  registerLeaderboards(app, { db, redis });
  registerLive(app, { db, redis });
  registerSocial(app, { db, redis });
  registerBilling(app, { db, redis, play, logger, key });
  registerAds(app, { db, redis });
  registerFlags(app, { db, redis });
  registerSignup(app, { db, redis });
  return app;
}
