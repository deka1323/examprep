-- AlterTable
ALTER TABLE "users" ADD COLUMN     "is_anonymous" BOOLEAN NOT NULL DEFAULT false;

-- Partial index (Prisma ignores it): finds long-idle anonymous accounts for cleanup.
CREATE INDEX "users_anonymous_created_at_idx" ON "users" ("created_at") WHERE "is_anonymous";
