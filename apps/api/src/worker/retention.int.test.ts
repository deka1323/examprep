import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import { MAINTENANCE_RETENTION } from "./redis-memory.ts";

const { runtime } = createTestRuntime();
const connection = new Redis({ ...runtime.redis.options, maxRetriesPerRequest: null });
const name = `retention-${crypto.randomUUID()}`;
const queue = new Queue(name, { connection });

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await connection.quit();
  await runtime.close();
});

it("keeps only the latest finished maintenance jobs", async () => {
  await queue.addBulk(Array.from({ length: 130 }, (_, i) => ({ name: "tick", data: { i } })));
  const worker = new Worker(name, async () => null, { connection, ...MAINTENANCE_RETENTION });
  try {
    await expect
      .poll(() => queue.getJobCountByTypes("waiting", "active"), { timeout: 10_000 })
      .toBe(0);
  } finally {
    await worker.close();
  }
  expect(await queue.getCompletedCount()).toBe(100);
});
