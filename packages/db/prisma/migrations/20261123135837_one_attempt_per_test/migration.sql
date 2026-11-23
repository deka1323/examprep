-- Partial unique index (Prisma ignores it): a student sits each mock test once, so ranks are fair.
CREATE UNIQUE INDEX "attempts_one_per_test_idx" ON "attempts" ("user_id", "test_id") WHERE "test_id" IS NOT NULL;
