import { describe, expect, it, vi } from "vitest";

import type { Logger } from "../logger.ts";
import type { Redis } from "../redis.ts";
import { checkRedisMemory, memoryUse } from "./redis-memory.ts";

const info = (used: number, max: number) =>
  `# Memory\r\nused_memory:${used}\r\nused_memory_human:x\r\nmaxmemory:${max}\r\nmaxmemory_policy:noeviction\r\n`;

async function warnings(used: number, max: number) {
  const warn = vi.fn();
  await checkRedisMemory(
    { info: async () => info(used, max) } as unknown as Redis,
    { warn } as unknown as Logger,
  );
  return warn.mock.calls.length;
}

describe("Redis memory check", () => {
  it("reads the share in use", () => {
    expect(memoryUse(info(64, 256))).toEqual({ used: 64, max: 256, share: 0.25 });
    expect(memoryUse(info(64, 0)).share).toBeNull();
  });

  it("warns from 70%, and never without a limit", async () => {
    expect(await warnings(69, 100)).toBe(0);
    expect(await warnings(70, 100)).toBe(1);
    expect(await warnings(500, 0)).toBe(0);
  });
});
