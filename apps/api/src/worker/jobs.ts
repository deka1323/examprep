import type { Database } from "@examprep/db";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { applyAttempt, periodOf, snapshotPeriod } from "./leaderboards.ts";

export interface JobDeps {
  db: Database;
  redis: Redis;
  logger: Logger;
}

/** What each outbox event sets off. Unknown types are fine: nothing listens to them yet. */
export async function handleEvent(deps: JobDeps, type: string, payload: Record<string, unknown>) {
  switch (type) {
    case "attempt.submitted":
    case "test.attempt_finished":
      return { leaderboards: await applyAttempt(deps.db, deps.redis, String(payload.attemptId)) };
    default:
      return { ignored: type };
  }
}

/**
 * Just after midnight (IST): freeze the boards of the periods that just ended — always the day,
 * the week on Mondays, the month on the 1st.
 */
export async function snapshotFinishedPeriods(deps: JobDeps, now = new Date()) {
  const justBefore = new Date(now.getTime() - 10 * 60_000);
  const saved = { DAILY: 0, WEEKLY: 0, MONTHLY: 0 };
  for (const period of ["DAILY", "WEEKLY", "MONTHLY"] as const) {
    if (periodOf(period, justBefore).key !== periodOf(period, now).key) {
      saved[period] = await snapshotPeriod(deps.db, deps.redis, period, justBefore);
    }
  }
  deps.logger.info(saved, "leaderboard snapshots");
  return saved;
}
