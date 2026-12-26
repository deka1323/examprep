import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";

/**
 * Finished maintenance jobs kept in Redis. BullMQ keeps every one by default, and the outbox
 * relay alone finishes 17,000 a day. Set on the worker, so it covers every scheduled job. The
 * failed count is capped too: a relay that keeps failing would fill Redis just as fast.
 */
export const MAINTENANCE_RETENTION = {
  removeOnComplete: { count: 100 },
  removeOnFail: { age: 14 * 24 * 60 * 60, count: 1_000 },
};

const WARN_AT = 0.7;

/** Reads `INFO memory`: the share of maxmemory in use, or null when there is no limit. */
export function memoryUse(info: string) {
  const field = (name: string) => Number(new RegExp(`^${name}:(\\d+)`, "m").exec(info)?.[1] ?? 0);
  const used = field("used_memory");
  const max = field("maxmemory");
  return { used, max, share: max > 0 ? used / max : null };
}

export async function checkRedisMemory(redis: Redis, logger: Logger) {
  const use = memoryUse(await redis.info("memory"));
  if (use.share !== null && use.share >= WARN_AT) {
    logger.warn(
      { usedBytes: use.used, maxBytes: use.max, usedPct: Math.round(use.share * 100) },
      "Redis is filling up: it refuses writes when full",
    );
  }
  return use;
}
