-- CreateEnum
CREATE TYPE "FitnessKind" AS ENUM ('RUN', 'WALK', 'CYCLE', 'PULL_UPS', 'PUSH_UPS', 'SIT_UPS', 'SQUATS', 'SKIPPING', 'LONG_JUMP', 'HIGH_JUMP', 'PLANK');

-- CreateEnum
CREATE TYPE "ActivitySource" AS ENUM ('GPS', 'STOPWATCH', 'MANUAL');

-- CreateEnum
CREATE TYPE "ActivityFeel" AS ENUM ('EASY', 'GOOD', 'HARD', 'TOO_HARD');

-- CreateEnum
CREATE TYPE "GoalPeriod" AS ENUM ('DAY', 'WEEK');

-- CreateEnum
CREATE TYPE "FitnessGender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- CreateTable
CREATE TABLE "fitness_profiles" (
    "user_id" UUID NOT NULL,
    "gender" "FitnessGender",
    "height_cm" SMALLINT,
    "weight_kg" SMALLINT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fitness_profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "fitness_activities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    "kind" "FitnessKind" NOT NULL,
    "source" "ActivitySource" NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "date" DATE NOT NULL,
    "moving_seconds" INTEGER NOT NULL,
    "elapsed_seconds" INTEGER NOT NULL,
    "distance_m" INTEGER NOT NULL,
    "polyline" TEXT,
    "splits" JSONB,
    "best_efforts" JSONB,
    "feel" "ActivityFeel",
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fitness_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fitness_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    "kind" "FitnessKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "logged_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fitness_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fitness_goals" (
    "user_id" UUID NOT NULL,
    "kind" "FitnessKind" NOT NULL,
    "period" "GoalPeriod" NOT NULL,
    "target" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fitness_goals_pkey" PRIMARY KEY ("user_id","kind")
);

-- CreateTable
CREATE TABLE "fitness_milestones" (
    "user_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "achieved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fitness_milestones_pkey" PRIMARY KEY ("user_id","code")
);

-- CreateTable
CREATE TABLE "pet_standards" (
    "id" UUID NOT NULL,
    "exam_paper_id" UUID NOT NULL,
    "kind" "FitnessKind" NOT NULL,
    "gender" "FitnessGender",
    "distance_m" INTEGER,
    "max_seconds" INTEGER,
    "min_value" INTEGER,
    "notes_en" TEXT,
    "notes_as" TEXT,
    "source_url" TEXT,
    "sort_order" SMALLINT NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pet_standards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fitness_activities_user_id_started_at_idx" ON "fitness_activities"("user_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "fitness_activities_user_id_date_idx" ON "fitness_activities"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "fitness_activities_user_id_client_id_key" ON "fitness_activities"("user_id", "client_id");

-- CreateIndex
CREATE INDEX "fitness_logs_user_id_kind_date_idx" ON "fitness_logs"("user_id", "kind", "date");

-- CreateIndex
CREATE INDEX "fitness_logs_user_id_date_idx" ON "fitness_logs"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "fitness_logs_user_id_client_id_key" ON "fitness_logs"("user_id", "client_id");

-- CreateIndex
CREATE INDEX "pet_standards_exam_paper_id_idx" ON "pet_standards"("exam_paper_id");

-- AddForeignKey
ALTER TABLE "fitness_profiles" ADD CONSTRAINT "fitness_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fitness_activities" ADD CONSTRAINT "fitness_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fitness_logs" ADD CONSTRAINT "fitness_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fitness_goals" ADD CONSTRAINT "fitness_goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fitness_milestones" ADD CONSTRAINT "fitness_milestones_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pet_standards" ADD CONSTRAINT "pet_standards_exam_paper_id_fkey" FOREIGN KEY ("exam_paper_id") REFERENCES "exam_papers"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written: sanity limits Prisma can't express.
ALTER TABLE "fitness_activities"
  ADD CONSTRAINT "fitness_activities_sane"
  CHECK ("distance_m" >= 0 AND "moving_seconds" >= 0 AND "elapsed_seconds" >= "moving_seconds");
ALTER TABLE "fitness_logs" ADD CONSTRAINT "fitness_logs_value_positive" CHECK ("value" > 0);
ALTER TABLE "fitness_goals" ADD CONSTRAINT "fitness_goals_target_positive" CHECK ("target" > 0);
ALTER TABLE "pet_standards"
  ADD CONSTRAINT "pet_standards_shape"
  CHECK (("distance_m" IS NOT NULL AND "max_seconds" IS NOT NULL) OR "min_value" IS NOT NULL);
