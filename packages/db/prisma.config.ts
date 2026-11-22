import "dotenv/config";
import { readFileSync } from "node:fs";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema",
  migrations: {
    path: "prisma/migrations",
    // Creates the external tables in the shadow database so diffs know they exist.
    initShadowDb: readFileSync(
      new URL("./prisma/sql/external-tables.sql", import.meta.url),
      "utf8",
    ),
  },
  experimental: {
    externalTables: true,
  },
  tables: {
    // pgvector tables with HNSW indexes Prisma can't express. Readable through the client,
    // never altered by Prisma migrations. See docs/SCHEMA.md.
    external: ["public.question_embeddings", "public.fact_embeddings"],
  },
  datasource: {
    // Optional so `prisma generate` works without a database (CI, Docker builds).
    url: process.env.DATABASE_URL ?? "",
  },
});
