import type { Database } from "@examprep/db";
import { Hono } from "hono";

import type { Auth } from "../auth.ts";
import type { Redis } from "../redis.ts";
import { registerCatalog } from "./catalog.ts";
import type { StudentEnv } from "./context.ts";
import { registerHome } from "./home.ts";
import { registerLeaderboards } from "./leaderboards.ts";
import { registerLive } from "./live.ts";
import { registerPractice } from "./practice.ts";
import { registerProfile } from "./profile.ts";
import { registerSocial } from "./social.ts";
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
}: {
  db: Database;
  auth: Auth;
  redis: Redis;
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

  registerProfile(app, { db });
  registerCatalog(app, { db });
  registerPractice(app, { db });
  registerHome(app, { db });
  registerTests(app, { db, redis });
  registerLeaderboards(app, { db, redis });
  registerLive(app, { db, redis });
  registerSocial(app, { db });
  return app;
}
