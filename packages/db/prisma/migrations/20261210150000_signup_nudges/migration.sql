-- CreateEnum
CREATE TYPE "SignupPromptAction" AS ENUM ('SHOWN', 'DISMISSED', 'ACCEPTED');

-- CreateTable
CREATE TABLE "student_devices" (
    "user_id" UUID NOT NULL,
    "device_hash" VARCHAR(64) NOT NULL,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_devices_pkey" PRIMARY KEY ("user_id","device_hash")
);

-- CreateTable
CREATE TABLE "signup_prompts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "moment" VARCHAR(32) NOT NULL,
    "action" "SignupPromptAction" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signup_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_devices_device_hash_idx" ON "student_devices"("device_hash");

-- CreateIndex
CREATE INDEX "signup_prompts_user_id_idx" ON "signup_prompts"("user_id");

-- CreateIndex
CREATE INDEX "signup_prompts_moment_created_at_idx" ON "signup_prompts"("moment", "created_at");

-- AddForeignKey
ALTER TABLE "student_devices" ADD CONSTRAINT "student_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signup_prompts" ADD CONSTRAINT "signup_prompts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

