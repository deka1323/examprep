import { Redis } from "ioredis";

export type { Redis };

export function createRedis(url: string): Redis {
  return new Redis(url, {
    // Fail fast instead of queueing commands forever while Redis is down; callers handle errors.
    maxRetriesPerRequest: 2,
    enableOfflineQueue: true,
    lazyConnect: false,
  });
}

/** Creates the key with `ttlSeconds` on first increment only; returns the new value. */
const INCREMENT_SCRIPT = `
local value = redis.call('INCR', KEYS[1])
if value == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return value
`;

/** Better Auth secondary storage: sessions cache and distributed rate limits. */
export function authStorage(redis: Redis, prefix = "auth:") {
  return {
    get: (key: string) => redis.get(prefix + key),
    getAndDelete: (key: string) => redis.getdel(prefix + key),
    increment: async (key: string, ttl: number) =>
      Number(await redis.eval(INCREMENT_SCRIPT, 1, prefix + key, ttl)),
    set: async (key: string, value: string, ttl?: number) => {
      if (ttl && ttl > 0) await redis.set(prefix + key, value, "EX", ttl);
      else await redis.set(prefix + key, value);
    },
    delete: async (key: string) => {
      await redis.del(prefix + key);
    },
  };
}
