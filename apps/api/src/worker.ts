import { createDatabase } from "@examprep/db";
import { Queue, Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";

import { loadEnv } from "@examprep/shared";
import { z } from "zod";

import { createLogger } from "./logger.ts";
import { createRedis } from "./redis.ts";
import { handleEvent, snapshotFinishedPeriods } from "./worker/jobs.ts";
import { pruneOutbox, relayOutbox } from "./worker/outbox.ts";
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
  }),
  process.env,
);
const logger = createLogger({ ...env, SERVICE_INSTANCE: "worker" });
const db = createDatabase({ url: env.DATABASE_URL, poolSize: 5, applicationName: "worker" });
const redis = createRedis(env.REDIS_URL);
// BullMQ needs its own connection that never gives up on a command.
const connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });

const deps = { db, redis, logger };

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
      default:
        throw new Error(`unknown job ${job.name}`);
    }
  },
  { connection, concurrency: 1 },
);
const eventsWorker = new Worker(
  "events",
  async (job) => handleEvent(deps, job.name, (job.data.payload ?? {}) as Record<string, unknown>),
  { connection, concurrency: 4 },
);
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
