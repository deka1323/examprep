import type { Database } from "@examprep/db";

/** Reads the minimum supported build from app_releases, cached so it costs one query a minute. */
export function cachedMinSupportedBuild(db: Database, ttlMs = 60_000) {
  let cached: { value: number | null; at: number } | undefined;
  return async (): Promise<number | null> => {
    if (cached && Date.now() - cached.at < ttlMs) return cached.value;
    const latest = await db.appRelease.findFirst({
      orderBy: { build: "desc" },
      select: { minSupportedBuild: true },
    });
    cached = { value: latest?.minSupportedBuild ?? null, at: Date.now() };
    return cached.value;
  };
}
