-- CreateEnum
CREATE TYPE "EngineJobRequestStatus" AS ENUM ('PENDING', 'STARTED', 'FAILED');

-- CreateTable
CREATE TABLE "engine_job_requests" (
    "id" UUID NOT NULL,
    "job" TEXT NOT NULL,
    "parameters" JSONB,
    "status" "EngineJobRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID,
    "prefect_run_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),

    CONSTRAINT "engine_job_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "engine_job_requests_status_created_at_idx" ON "engine_job_requests"("status", "created_at");
