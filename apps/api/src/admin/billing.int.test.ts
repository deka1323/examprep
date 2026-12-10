import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";

const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const res = await jsonRequest(runtime, method, `/admin/v1${path}`, body, cookie);
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
};

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, plans, app_config, audit_logs RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
});

afterAll(async () => {
  await runtime.close();
});

describe("admin billing", () => {
  it("creates plans and offers, checks them against Play's rules, and audits it", async () => {
    const base = {
      code: "pro-monthly",
      nameEn: "Pro monthly",
      tier: "PRO",
      scope: "ALL_EXAMS",
      billing: "SUBSCRIPTION",
      playProductId: "pro",
      displayPricePaise: 19900,
    };
    // A subscription needs its base plan.
    await send("POST", "/plans", base, 400);
    const plan = await send<{ id: string; isActive: boolean }>(
      "POST",
      "/plans",
      { ...base, playBasePlanId: "monthly", features: [{ en: "Mock tests", as: null }] },
      201,
    );
    expect(plan.isActive).toBe(false);
    await send("POST", "/plans", { ...base, playBasePlanId: "monthly" }, 409);

    const offer = await send<{ id: string }>(
      "POST",
      `/plans/${plan.id}/offers`,
      {
        playOfferId: "bihu",
        kind: "SEASONAL",
        labelEn: "Bihu offer",
        discountPct: 30,
        isAutoApplied: true,
      },
      201,
    );
    await send("PATCH", `/offers/${offer.id}`, { isActive: false });
    await send("PATCH", `/plans/${plan.id}`, { isActive: true });

    const listed = await send<Array<{ offers: unknown[]; isActive: boolean }>>("GET", "/plans");
    expect(listed[0]).toMatchObject({ isActive: true });
    expect(listed[0]!.offers).toHaveLength(1);

    // Once sold, what a plan sells is fixed.
    const student = await runtime.db.user.create({
      data: { name: "S", email: "s@example.test", kind: "STUDENT" },
    });
    await runtime.db.purchase.create({
      data: { userId: student.id, planId: plan.id, purchaseToken: "tok-admin-1", state: "ACTIVE" },
    });
    await send("PATCH", `/plans/${plan.id}`, { tier: "BASIC" }, 409);
    await send("PATCH", `/plans/${plan.id}`, { nameEn: "Pro · monthly" });

    const actions = await runtime.db.auditLog.findMany({ select: { action: true } });
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(["plan.create", "offer.create", "offer.update", "plan.update"]),
    );
  });

  it("edits tier limits (validated) and grants and revokes access with a reason", async () => {
    const before = await send<{ isDefault: boolean; value: { FREE: { dailyQuestions: number } } }>(
      "GET",
      "/tiers",
    );
    expect(before.isDefault).toBe(true);
    await send("PUT", "/tiers", { FREE: { dailyQuestions: 0 } }, 400);
    const before2 = await send<{ defaults: Record<"FREE" | "BASIC" | "PRO", object> }>(
      "GET",
      "/tiers",
    );
    const limits = {
      ...before2.defaults,
      FREE: { ...before2.defaults.FREE, dailyQuestions: 40, quizzesPerWeek: 5 },
    };
    // Old-style limits (from earlier plans) are refused.
    await send(
      "PUT",
      "/tiers",
      { ...limits, FREE: { dailyQuestions: 40, paidTests: false, ads: true } },
      400,
    );
    await send("PUT", "/tiers", limits);
    expect((await send<{ value: typeof limits }>("GET", "/tiers")).value).toEqual(limits);

    const student = await runtime.db.user.create({
      data: { name: "G", email: "g@example.test", kind: "STUDENT", phoneNumber: "+919855555551" },
    });
    expect(await send<unknown[]>("GET", "/students?q=55555551")).toHaveLength(1);
    await send("POST", `/students/${student.id}/entitlements`, { tier: "PRO", days: 30 }, 400);
    const grant = await send<{ id: string; source: string }>(
      "POST",
      `/students/${student.id}/entitlements`,
      { tier: "PRO", days: 30, note: "giveaway winner" },
      201,
    );
    expect(grant.source).toBe("STAFF_GRANT");
    await send("POST", `/entitlements/${grant.id}/revoke`, {});
    const view = await send<{ entitlements: Array<{ revokedAt: string | null }> }>(
      "GET",
      `/students/${student.id}/billing`,
    );
    expect(view.entitlements[0]!.revokedAt).not.toBeNull();
  });
});
