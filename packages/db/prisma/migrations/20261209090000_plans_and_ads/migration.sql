-- Plans (Basic free / Pro): free Study topic and notes subject choices, the purchase timeline,
-- staff refunds, and daily ad counts.
-- CreateEnum
CREATE TYPE "PurchaseEventSource" AS ENUM ('APP', 'RTDN', 'RECONCILE', 'ADMIN');

-- CreateEnum
CREATE TYPE "FreeChoiceKind" AS ENUM ('STUDY_TOPIC', 'NOTES_SUBJECT');

-- CreateEnum
CREATE TYPE "AdEventKind" AS ENUM ('REQUESTED', 'SHOWN', 'CLICKED', 'FAILED', 'REWARDED');

-- AlterTable
ALTER TABLE "purchases" ADD COLUMN     "refund_reason" TEXT,
ADD COLUMN     "refunded_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "purchase_events" (
    "id" UUID NOT NULL,
    "purchase_id" UUID,
    "purchase_token" TEXT NOT NULL,
    "source" "PurchaseEventSource" NOT NULL,
    "type" TEXT NOT NULL,
    "state" "PurchaseState",
    "actor_id" UUID,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "free_choices" (
    "user_id" UUID NOT NULL,
    "kind" "FreeChoiceKind" NOT NULL,
    "scope" TEXT NOT NULL,
    "choice_id" UUID NOT NULL,
    "chosen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "free_choices_pkey" PRIMARY KEY ("user_id","kind","scope")
);

-- CreateTable
CREATE TABLE "ad_daily_stats" (
    "date" DATE NOT NULL,
    "placement" TEXT NOT NULL,
    "event" "AdEventKind" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "users" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ad_daily_stats_pkey" PRIMARY KEY ("date","placement","event")
);

-- CreateIndex
CREATE INDEX "purchase_events_purchase_id_created_at_idx" ON "purchase_events"("purchase_id", "created_at");

-- CreateIndex
CREATE INDEX "purchase_events_created_at_idx" ON "purchase_events"("created_at");

-- CreateIndex
CREATE INDEX "purchases_created_at_idx" ON "purchases"("created_at");

-- AddForeignKey
ALTER TABLE "purchase_events" ADD CONSTRAINT "purchase_events_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "free_choices" ADD CONSTRAINT "free_choices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
