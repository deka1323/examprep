import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "./generated/prisma/client.ts";

export * from "./generated/prisma/client.ts";

export type Database = PrismaClient;

export interface DatabaseOptions {
  /** postgresql:// URL. In production this points at PgBouncer, not Postgres directly. */
  url: string;
  /** Connections this process may hold. Keep the sum over all processes under PgBouncer's limit. */
  poolSize?: number;
  /** Used in pg_stat_activity, so slow queries can be traced to a service. */
  applicationName?: string;
}

/**
 * Creates the Prisma client for one service. Each service creates exactly one and closes it on
 * shutdown (`await db.$disconnect()`).
 */
export function createDatabase({ url, poolSize = 10, applicationName }: DatabaseOptions): Database {
  const adapter = new PrismaPg({
    connectionString: url,
    max: poolSize,
    ...(applicationName ? { application_name: applicationName } : {}),
  });
  return new PrismaClient({ adapter });
}
