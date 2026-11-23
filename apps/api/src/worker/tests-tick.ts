import type { Database } from "@examprep/db";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { checkpointKey, readCheckpoint } from "../student/tests.ts";
import { finishTestAttempt, rankTest, SUBMIT_GRACE_MS } from "../tests/scoring.ts";

/**
 * Moves mock tests through their life, every minute:
 *  1. attempts whose time ran out (plus the submit grace) end with their last checkpoint;
 *  2. scheduled tests whose window has opened become LIVE;
 *  3. once the window has closed (plus grace) the test is CLOSED and ranked;
 *  4. at the results time it is ranked again (late finishers included) and RESULTS_PUBLISHED.
 * Every step is idempotent, so a missed or repeated tick is harmless.
 */
export async function tickTests(
  deps: { db: Database; redis: Redis; logger: Logger },
  now = new Date(),
) {
  const { db, redis, logger } = deps;
  const graceSeconds = SUBMIT_GRACE_MS / 1000;

  const expired = await db.$queryRaw<Array<{ id: string }>>`
    SELECT a.id::text AS id
      FROM attempts a JOIN tests t ON t.id = a.test_id
     WHERE a.kind = 'TEST' AND a.status = 'IN_PROGRESS'
       AND LEAST(a.started_at + make_interval(mins => t.duration_minutes), t.closes_at)
           + make_interval(secs => ${graceSeconds}) < ${now}
     LIMIT 500`;
  for (const { id } of expired) {
    const answers = await readCheckpoint(redis, id);
    await finishTestAttempt(db, { attemptId: id, answers, status: "EXPIRED", now });
    await redis.del(checkpointKey(id));
  }

  const opened = await db.test.updateMany({
    where: { status: "SCHEDULED", opensAt: { lte: now } },
    data: { status: "LIVE" },
  });

  const closing = await db.test.findMany({
    where: {
      status: { in: ["SCHEDULED", "LIVE"] },
      closesAt: { lte: new Date(now.getTime() - SUBMIT_GRACE_MS) },
    },
    select: { id: true },
  });
  for (const { id } of closing) {
    const stillRunning = await db.attempt.count({ where: { testId: id, status: "IN_PROGRESS" } });
    if (stillRunning > 0) continue; // the next tick expires them first
    await rankTest(db, id);
    await db.test.update({ where: { id }, data: { status: "CLOSED" } });
  }

  const publishing = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id FROM tests
     WHERE status = 'CLOSED' AND COALESCE(results_at, closes_at) <= ${now}`;
  for (const { id } of publishing) {
    await rankTest(db, id);
    await db.$transaction([
      db.test.update({ where: { id }, data: { status: "RESULTS_PUBLISHED" } }),
      db.outboxEvent.create({
        data: { type: "test.results_published", aggregateId: id, payload: { testId: id } },
      }),
    ]);
  }

  const summary = {
    expired: expired.length,
    opened: opened.count,
    closed: closing.length,
    published: publishing.length,
  };
  if (Object.values(summary).some(Boolean)) logger.info(summary, "tests tick");
  return summary;
}
