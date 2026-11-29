import { describe, expect, it } from "vitest";

import { isValidCron } from "./engine-jobs.ts";

describe("cron schedules", () => {
  it.each([
    "15 1 * * *",
    "0 6,12,18 * * *",
    "*/30 * * * *",
    "15,45 * * * *",
    "30 5 * * 0",
    "0 9-17/2 * * 1-5",
  ])("accepts %s", (cron) => expect(isValidCron(cron)).toBe(true));

  it.each([
    "",
    "* * * *",
    "60 * * * *",
    "0 24 * * *",
    "0 0 0 * *",
    "0 0 * 13 *",
    "0 0 * * 8",
    "5-1 * * * *",
    "*/0 * * * *",
    "0 9 * * MON",
    "every day",
  ])("refuses %j", (cron) => expect(isValidCron(cron)).toBe(false));
});
