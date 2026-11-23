import { createDatabase } from "@examprep/db";
import { Queue, Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";

import { loadEnv } from "@examprep/shared";
import { z } from "zod";

import { createLogger } from "./logger.ts";
import { createRedis } from "./redis.ts";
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

const QUEUE = "maintenance";
const queue = new Queue(QUEUE, { connection });
await queue.upsertJobScheduler("tests-tick", { every: 60_000 }, { name: "tests:tick" });

const worker = new Worker(
  QUEUE,
  async (job) => {
    if (job.name === "tests:tick") return tickTests({ db, redis, logger });
    throw new Error(`unknown job ${job.name}`);
  },
  { connection, concurrency: 1 },
);
worker.on("failed", (job, error) => logger.error({ err: error, job: job?.name }, "job failed"));
logger.info({ queue: QUEUE }, "worker started");

async function shutdown(signal: string) {
  logger.info({ signal }, "worker stopping");
  await worker.close(); // lets the running job finish
  await queue.close();
  await Promise.allSettled([db.$disconnect(), redis.quit(), connection.quit()]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
