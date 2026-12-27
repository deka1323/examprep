import type { Database } from "@examprep/db";

/**
 * Old updates: each native build keeps its latest ten and everything from the last 90 days; files
 * no kept update uses go too (a day's grace for a publish in progress).
 */
export async function pruneOta(db: Database) {
  const updates = await db.$executeRaw`
    DELETE FROM ota_updates WHERE id IN (
      SELECT id FROM (
        SELECT id, created_at,
               row_number() OVER (PARTITION BY runtime_version ORDER BY created_at DESC) AS place
          FROM ota_updates) u
       WHERE place > 10 AND created_at < now() - interval '90 days')`;
  const files = await db.$executeRaw`
    DELETE FROM ota_assets a
     WHERE a.created_at < now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM ota_updates u WHERE a.hash = ANY(u.asset_hashes))`;
  return { updates, files };
}
