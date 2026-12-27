-- CreateEnum
CREATE TYPE "OtaStatus" AS ENUM ('ACTIVE', 'ROLLED_BACK', 'EMBEDDED');

-- CreateTable
CREATE TABLE "ota_runtimes" (
    "runtime_version" TEXT NOT NULL,
    "app_version" TEXT NOT NULL,
    "build" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ota_runtimes_pkey" PRIMARY KEY ("runtime_version")
);

-- CreateTable
CREATE TABLE "ota_updates" (
    "id" UUID NOT NULL,
    "runtime_version" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "git_sha" TEXT,
    "status" "OtaStatus" NOT NULL DEFAULT 'ACTIVE',
    "rollout_pct" SMALLINT NOT NULL DEFAULT 0,
    "manifest" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "undo_id" UUID,
    "undo_manifest" TEXT,
    "undo_signature" TEXT,
    "embedded_directive" TEXT NOT NULL,
    "embedded_signature" TEXT NOT NULL,
    "asset_hashes" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ota_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ota_assets" (
    "hash" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "gzipped" BOOLEAN NOT NULL,
    "bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ota_assets_pkey" PRIMARY KEY ("hash")
);

-- CreateIndex
CREATE UNIQUE INDEX "ota_updates_undo_id_key" ON "ota_updates"("undo_id");

-- CreateIndex
CREATE INDEX "ota_updates_runtime_version_created_at_idx" ON "ota_updates"("runtime_version", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "ota_updates" ADD CONSTRAINT "ota_updates_runtime_version_fkey" FOREIGN KEY ("runtime_version") REFERENCES "ota_runtimes"("runtime_version") ON DELETE RESTRICT ON UPDATE CASCADE;

