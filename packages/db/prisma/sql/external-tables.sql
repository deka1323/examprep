-- External tables (prisma.config.ts → tables.external). Prisma never alters them; it runs this
-- script on its shadow database before diffing so it knows they exist. The real tables, with
-- their foreign keys and HNSW indexes, are created by hand-written SQL in the migrations.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS "question_embeddings" (
  "question_id" UUID PRIMARY KEY,
  "model" TEXT NOT NULL,
  "embedding" vector(1024) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "fact_embeddings" (
  "fact_id" UUID PRIMARY KEY,
  "model" TEXT NOT NULL,
  "embedding" vector(1024) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
