import { describe, expect, it } from "vitest";

import { monthRange } from "../admin/creators.ts";
import { COUPON_CODE, meetsEligibility, normalizeCode } from "./coupons.ts";

const now = new Date("2026-11-24T10:00:00Z");
const student = {
  createdAt: new Date("2026-11-20T10:00:00Z"),
  districtId: "d-1",
  paperIds: ["p-1"],
  paidBefore: false,
  activeNow: false,
};

describe("coupon codes", () => {
  it("are typed loosely and stored upper-case", () => {
    expect(normalizeCode(" asha 10 ")).toBe("ASHA10");
    expect(COUPON_CODE.test("ASHA10")).toBe(true);
    expect(COUPON_CODE.test("A")).toBe(false);
  });
});

describe("eligibility", () => {
  it("lets everyone in with no rules", () => {
    expect(meetsEligibility({}, student, now)).toBe(true);
  });

  it("checks each rule", () => {
    expect(meetsEligibility({ newUsersWithinDays: 7 }, student, now)).toBe(true);
    expect(meetsEligibility({ newUsersWithinDays: 2 }, student, now)).toBe(false);
    expect(meetsEligibility({ noPriorPurchase: true }, { ...student, paidBefore: true }, now)).toBe(
      false,
    );
    expect(meetsEligibility({ lapsedOnly: true }, student, now)).toBe(false);
    expect(
      meetsEligibility(
        { lapsedOnly: true },
        { ...student, paidBefore: true, activeNow: false },
        now,
      ),
    ).toBe(true);
    expect(meetsEligibility({ districtIds: ["d-2"] }, student, now)).toBe(false);
    expect(meetsEligibility({ examPaperIds: ["p-9", "p-1"] }, student, now)).toBe(true);
  });
});

describe("monthRange", () => {
  it("is an IST calendar month", () => {
    const [start, end] = monthRange("2026-12");
    expect(start.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });
});
