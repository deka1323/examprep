import type { Database } from "@examprep/db";

import { grantsOf, tierOf } from "../billing/access.ts";
import { flagOn, readFlags } from "../flags.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp } from "./context.ts";

/** The feature flags as they apply to this student and this build. */
export function registerFlags(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  app.get("/flags", async (c) => {
    const userId = c.get("student").id;
    const header = c.req.header("X-App-Build");
    const build = header === undefined ? null : Number(header);
    const now = new Date();
    const [flags, grants] = await Promise.all([
      readFlags(db, redis),
      grantsOf(db, redis, userId, now),
    ]);
    const isPro = tierOf(grants, now) === "PRO";
    return c.json({
      flags: Object.fromEntries(flags.map((f) => [f.key, flagOn(f, { userId, build, isPro })])),
    });
  });
}
