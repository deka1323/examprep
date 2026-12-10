-- Daily practice: attempts that belong to the day's practice (the daily mix).
ALTER TABLE "attempts" ADD COLUMN "is_daily" BOOLEAN NOT NULL DEFAULT false;
