import { writeFile } from "node:fs/promises";

import { createDatabase } from "@examprep/db";
import { Queue, Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";

import { loadEnv } from "@examprep/shared";
import { z } from "zod";

import { playFromEnv } from "./billing/play.ts";
import { runCreatorEarnings } from "./billing/earnings.ts";
import { reconcilePurchases } from "./billing/sync.ts";
import { createLogger } from "./logger.ts";
import { pruneOta } from "./ota/prune.ts";
import { createRedis } from "./redis.ts";
import { handleEvent, snapshotFinishedPeriods } from "./worker/jobs.ts";
import { pruneOutbox, relayOutbox } from "./worker/outbox.ts";
import { checkRedisMemory, MAINTENANCE_RETENTION } from "./worker/redis-memory.ts";
import { tickTests } from "./worker/tests-tick.ts";

/**
 * Background jobs (one process; run more for throughput, BullMQ hands each job to one of them).
 * Scheduled jobs live in Redis (job schedulers), so a restart or a second worker never
 * duplicates them.
 */
// Least privilege: the worker gets only the database, Redis and logging settings (no auth secret).
const env = loadEnv(
  z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Empty (as Compose passes an unset value) means unset.
    PLAY_PACKAGE_NAME: z
      .string()
      .transform((v) => v || undefined)
      .optional(),
    PLAY_SERVICE_ACCOUNT_JSON: z
      .string()
      .transform((v) => v || undefined)
      .optional(),
  }),
  process.env,
);
const logger = createLogger({ ...env, SERVICE_INSTANCE: "worker" });
const db = createDatabase({ url: env.DATABASE_URL, poolSize: 5, applicationName: "worker" });
const redis = createRedis(env.REDIS_URL);
// BullMQ needs its own connection that never gives up on a command.
const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });

const deps = { db, redis, logger };
const play = playFromEnv(env);
const billingEnabled = Boolean(env.PLAY_PACKAGE_NAME && env.PLAY_SERVICE_ACCOUNT_JSON);

// Scheduled maintenance, one at a time.
const maintenance = new Queue("maintenance", { connection });
await maintenance.upsertJobScheduler("tests-tick", { every: 60_000 }, { name: "tests:tick" });
await maintenance.upsertJobScheduler("outbox-relay", { every: 5_000 }, { name: "outbox:relay" });
await maintenance.upsertJobScheduler(
  "outbox-prune",
  { pattern: "40 3 * * *", tz: "Asia/Kolkata" },
  { name: "outbox:prune" },
);
await maintenance.upsertJobScheduler(
  "leaderboards-snapshot",
  { pattern: "5 0 * * *", tz: "Asia/Kolkata" },
  { name: "leaderboards:snapshot" },
);

// Creator earnings: qualified signups, Pro purchases, refunds, holds that ended.
await maintenance.upsertJobScheduler(
  "creator-earnings",
  { every: 15 * 60_000 },
  { name: "creators:earnings" },
);

await maintenance.upsertJobScheduler(
  "ota-prune",
  { pattern: "50 3 * * *", tz: "Asia/Kolkata" },
  { name: "ota:prune" },
);

// Warns in the logs well before Redis is full (it then refuses writes and every job stops).
await maintenance.upsertJobScheduler(
  "redis-memory",
  { every: 5 * 60_000 },
  { name: "redis:memory" },
);

// Safety net for missed Play notifications: renewals, lapses, pending and unacknowledged purchases.
if (billingEnabled) {
  await maintenance.upsertJobScheduler(
    "billing-reconcile",
    { pattern: "10 4 * * *", tz: "Asia/Kolkata" },
    { name: "billing:reconcile" },
  );
} else {
  await maintenance.removeJobScheduler("billing-reconcile");
}

// Outbox events, handed over by the relay; several at a time, retried with back-off.
const events = new Queue("events", { connection });

const maintenanceWorker = new Worker(
  "maintenance",
  async (job) => {
    switch (job.name) {
      case "tests:tick":
        return tickTests(deps);
      case "outbox:relay":
        return { relayed: await relayOutbox(db, events) };
      case "outbox:prune":
        return { pruned: await pruneOutbox(db) };
      case "leaderboards:snapshot":
        return snapshotFinishedPeriods(deps);
      case "creators:earnings":
        return runCreatorEarnings(deps);
      case "ota:prune":
        return pruneOta(db);
      case "redis:memory":
        return checkRedisMemory(redis, logger);
      case "billing:reconcile":
        return reconcilePurchases({ ...deps, play });
      default:
        throw new Error(`unknown job ${job.name}`);
    }
  },
  { connection, concurrency: 1, ...MAINTENANCE_RETENTION },
);
const eventsWorker = new Worker(
  "events",
  async (job) => handleEvent(deps, job.name, (job.data.payload ?? {}) as Record<string, unknown>),
  { connection, concurrency: 4 },
);
// Heartbeat for the container health check: the outbox relay runs every 5 s and touches the
// database and Redis, so a fresh file means the whole loop works. No HTTP server needed.
const HEARTBEAT_FILE = "/tmp/worker-heartbeat";
maintenanceWorker.on("completed", (job) => {
  if (job.name === "outbox:relay") {
    writeFile(HEARTBEAT_FILE, String(Date.now())).catch((error: unknown) =>
      logger.warn({ err: error }, "could not write the heartbeat file"),
    );
  }
});
for (const w of [maintenanceWorker, eventsWorker]) {
  w.on("failed", (job, error) =>
    logger.error({ err: error, job: job?.name, queue: w.name }, "job failed"),
  );
}
logger.info({ queues: ["maintenance", "events"] }, "worker started");

async function shutdown(signal: string) {
  logger.info({ signal }, "worker stopping");
  // Lets the running jobs finish.
  await Promise.all([maintenanceWorker.close(), eventsWorker.close()]);
  await Promise.all([maintenance.close(), events.close()]);
  await Promise.allSettled([db.$disconnect(), redis.quit(), connection.quit()]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
