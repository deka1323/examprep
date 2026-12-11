-- CreateEnum
CREATE TYPE "CreatorStatus" AS ENUM ('INVITED', 'ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "BankAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'REPLACED');

-- CreateEnum
CREATE TYPE "EarningKind" AS ENUM ('SIGNUP', 'PRO', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "EarningStatus" AS ENUM ('PENDING', 'PAYABLE', 'SETTLED', 'REVERSED');

-- CreateEnum
CREATE TYPE "AttributionMethod" AS ENUM ('LINK', 'CODE', 'ADMIN', 'SELF_REPORT', 'CLICK_MATCH');

-- CreateEnum
CREATE TYPE "HeardFrom" AS ENUM ('YOUTUBE', 'INSTAGRAM', 'FACEBOOK', 'TELEGRAM', 'WHATSAPP', 'FRIEND', 'PLAY_STORE', 'COACHING', 'OTHER');

-- CreateEnum
CREATE TYPE "TouchKind" AS ENUM ('INSTALL', 'CODE', 'SELF_REPORT', 'CLICK_MATCH', 'ADMIN');

-- AlterEnum
ALTER TYPE "OfferKind" ADD VALUE 'COMBINED';

-- AlterEnum
ALTER TYPE "UserKind" ADD VALUE 'CREATOR';

-- DropForeignKey
ALTER TABLE "coupons" DROP CONSTRAINT "coupons_creator_id_fkey";

-- DropIndex
DROP INDEX "coupons_creator_id_idx";

-- DropIndex
DROP INDEX "user_attributions_creator_id_idx";

-- AlterTable
ALTER TABLE "coupons" DROP COLUMN "creator_id";

-- AlterTable
ALTER TABLE "creators" DROP COLUMN "contact",
DROP COLUMN "is_active",
DROP COLUMN "rev_share_bps",
ADD COLUMN     "address" TEXT,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "invite_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "invite_token_hash" TEXT,
ADD COLUMN     "is_listed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "legal_name" TEXT,
ADD COLUMN     "links" JSONB,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "offer_id" UUID,
ADD COLUMN     "onboarded_at" TIMESTAMPTZ(3),
ADD COLUMN     "pan_enc" TEXT,
ADD COLUMN     "pan_last4" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "pro_rate_paise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "signup_rate_paise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" "CreatorStatus" NOT NULL DEFAULT 'INVITED',
ADD COLUMN     "terms_accepted_at" TIMESTAMPTZ(3),
ADD COLUMN     "terms_accepted_ip" TEXT,
ADD COLUMN     "terms_signature" TEXT,
ADD COLUMN     "terms_version" TEXT,
ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "user_id" UUID;

-- Creators made before codes existed get a placeholder code (staff rename it in the panel).
UPDATE "creators" SET "code" = 'CREATOR-' || upper(substr(replace("id"::text, '-', ''), 25, 8)) WHERE "code" IS NULL;
ALTER TABLE "creators" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "creators" ALTER COLUMN "updated_at" DROP DEFAULT;
-- Old creators were active collaborations.
UPDATE "creators" SET "status" = 'ACTIVE';

-- AlterTable
ALTER TABLE "play_offers" ADD COLUMN     "price_paise" INTEGER;

-- AlterTable
ALTER TABLE "user_attributions" ADD COLUMN     "credited_at" TIMESTAMPTZ(3),
ADD COLUMN     "heard_from" "HeardFrom",
ADD COLUMN     "heard_from_text" TEXT,
ADD COLUMN     "locked_at" TIMESTAMPTZ(3),
ADD COLUMN     "method" "AttributionMethod",
ADD COLUMN     "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Credits made before methods existed came from a typed code.
UPDATE "user_attributions" SET "method" = 'CODE', "locked_at" = "created_at", "credited_at" = "created_at"
  WHERE "creator_id" IS NOT NULL;

-- CreateTable
CREATE TABLE "creator_bank_accounts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "status" "BankAccountStatus" NOT NULL DEFAULT 'PENDING',
    "holder_name" TEXT NOT NULL,
    "account_number_enc" TEXT,
    "account_last4" TEXT,
    "ifsc" TEXT,
    "bank_name" TEXT,
    "upi_id" TEXT,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "review_note" TEXT,

    CONSTRAINT "creator_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creator_earnings" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "kind" "EarningKind" NOT NULL,
    "user_id" UUID,
    "purchase_id" UUID,
    "method" "AttributionMethod" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" "EarningStatus" NOT NULL DEFAULT 'PENDING',
    "event_at" TIMESTAMPTZ(3) NOT NULL,
    "payable_at" TIMESTAMPTZ(3) NOT NULL,
    "payout_id" UUID,
    "reversed_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "creator_earnings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creator_payouts" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "students_count" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "paid_on" TIMESTAMPTZ(3) NOT NULL,
    "payee" TEXT NOT NULL,
    "note" TEXT,
    "recorded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "creator_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attribution_touches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "TouchKind" NOT NULL,
    "creator_id" UUID,
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attribution_touches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "link_clicks" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "network_hash" TEXT NOT NULL,
    "device_model" TEXT,
    "matched_user_id" UUID,
    "matched_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "link_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "creator_bank_accounts_creator_id_status_idx" ON "creator_bank_accounts"("creator_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "creator_earnings_key_key" ON "creator_earnings"("key");

-- CreateIndex
CREATE INDEX "creator_earnings_creator_id_status_idx" ON "creator_earnings"("creator_id", "status");

-- CreateIndex
CREATE INDEX "creator_earnings_status_payable_at_idx" ON "creator_earnings"("status", "payable_at");

-- CreateIndex
CREATE INDEX "creator_earnings_user_id_idx" ON "creator_earnings"("user_id");

-- CreateIndex
CREATE INDEX "creator_payouts_creator_id_paid_on_idx" ON "creator_payouts"("creator_id", "paid_on");

-- CreateIndex
CREATE INDEX "attribution_touches_user_id_created_at_idx" ON "attribution_touches"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "attribution_touches_creator_id_idx" ON "attribution_touches"("creator_id");

-- CreateIndex
CREATE INDEX "link_clicks_network_hash_created_at_idx" ON "link_clicks"("network_hash", "created_at");

-- CreateIndex
CREATE INDEX "link_clicks_created_at_idx" ON "link_clicks"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "creators_code_key" ON "creators"("code");

-- CreateIndex
CREATE UNIQUE INDEX "creators_invite_token_hash_key" ON "creators"("invite_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "creators_user_id_key" ON "creators"("user_id");

-- CreateIndex
CREATE INDEX "creators_status_idx" ON "creators"("status");

-- CreateIndex
CREATE INDEX "user_attributions_creator_id_method_idx" ON "user_attributions"("creator_id", "method");

-- CreateIndex
CREATE INDEX "user_attributions_heard_from_idx" ON "user_attributions"("heard_from");

-- AddForeignKey
ALTER TABLE "creators" ADD CONSTRAINT "creators_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "play_offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creators" ADD CONSTRAINT "creators_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_bank_accounts" ADD CONSTRAINT "creator_bank_accounts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_earnings" ADD CONSTRAINT "creator_earnings_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_earnings" ADD CONSTRAINT "creator_earnings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_earnings" ADD CONSTRAINT "creator_earnings_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_earnings" ADD CONSTRAINT "creator_earnings_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "creator_payouts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creator_payouts" ADD CONSTRAINT "creator_payouts_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribution_touches" ADD CONSTRAINT "attribution_touches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribution_touches" ADD CONSTRAINT "attribution_touches_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "link_clicks" ADD CONSTRAINT "link_clicks_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "creators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

