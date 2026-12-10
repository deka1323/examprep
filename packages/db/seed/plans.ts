// The plans sold in the app. Idempotent: re-running updates the wording and price shown; it
// never changes what an existing plan sells (tier, scope, billing, Play product), because past
// purchases must keep meaning the same thing.
//
//   pnpm db:seed:plans
//
// Basic is free and needs no plan row. Pro is a one-time Google Play product ("pro_pass"):
// everything, for every exam the student prepares for, until 15 days after their last exam.
// Create the product in Play Console with the same id and price before switching it on.
import { createDatabase } from "../src/index.ts";

const db = createDatabase({ url: process.env.DATABASE_URL ?? "", applicationName: "seed-plans" });

const PRO = {
  code: "pro-exam-pass",
  nameEn: "Pro",
  nameAs: "প্ৰ'",
  tier: "PRO" as const,
  scope: "ALL_EXAMS" as const,
  billing: "EXAM_PASS" as const,
  playProductId: "pro_pass",
  playBasePlanId: null,
  displayPricePaise: 14900,
  features: [
    { en: "Unlimited daily practice", as: "অসীম দৈনিক অনুশীলন" },
    { en: "Every Study topic", as: "অধ্যয়নৰ সকলো বিষয়" },
    { en: "Notes for every subject", as: "সকলো বিষয়ৰ টোকা" },
    { en: "Mock tests", as: "মক টেষ্ট" },
    { en: "Progress analysis", as: "অগ্ৰগতিৰ বিশ্লেষণ" },
    { en: "Unlimited quizzes", as: "অসীম কুইজ" },
    { en: "No ads", as: "বিজ্ঞাপন নাই" },
  ],
  sortOrder: 0,
};

const existing = await db.plan.findUnique({ where: { code: PRO.code } });
if (existing) {
  await db.plan.update({
    where: { code: PRO.code },
    data: {
      nameEn: PRO.nameEn,
      nameAs: PRO.nameAs,
      displayPricePaise: PRO.displayPricePaise,
      features: PRO.features,
    },
  });
  console.log(`updated ${PRO.code}`);
} else {
  // Created switched off: switch it on in the admin panel once the Play product exists.
  await db.plan.create({ data: { ...PRO, isActive: false } });
  console.log(`created ${PRO.code} (inactive)`);
}
await db.$disconnect();
