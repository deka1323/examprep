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

  it("finds a student by email and deletes them, keeping the purchase and an anonymous log", async () => {
    const student = await runtime.db.user.create({
      data: { name: "D", email: "dipa@example.test", kind: "STUDENT" },
    });
    const keep = await runtime.db.user.create({
      data: { name: "K", email: "keep@example.test", kind: "STUDENT" },
    });
    const plan = await runtime.db.plan.findFirstOrThrow();
    const purchase = await runtime.db.purchase.create({
      data: { userId: student.id, planId: plan.id, purchaseToken: "tok-delete", state: "ACTIVE" },
    });

    // The whole address, in any case; part of one finds nobody.
    const found = await send<Array<{ id: string; email: string }>>(
      "GET",
      "/students?q=Dipa%40example.test",
    );
    expect(found).toMatchObject([{ id: student.id, email: "dipa@example.test" }]);
    expect(await send<unknown[]>("GET", "/students?q=%40example.test")).toHaveLength(0);

    await send("DELETE", `/students/${student.id}`, {}, 400);
    const remove = (id: string) =>
      jsonRequest(runtime, "DELETE", `/admin/v1/students/${id}`, { confirm: "DELETE" }, cookie);
    expect((await remove(student.id)).status).toBe(204);

    expect(await runtime.db.user.findUnique({ where: { id: student.id } })).toBeNull();
    expect(await runtime.db.user.findUnique({ where: { id: keep.id } })).not.toBeNull();
    expect(
      await runtime.db.purchase.findUniqueOrThrow({ where: { id: purchase.id } }),
    ).toMatchObject({ userId: null });
    const log = await runtime.db.auditLog.findFirstOrThrow({ where: { action: "student.delete" } });
    expect(log).toMatchObject({ entityId: student.id, before: null, after: null });
    expect((await remove(student.id)).status).toBe(404);
  });

  it("won't delete staff or creators, and only the owner can delete", async () => {
    const owner = await runtime.db.user.findUniqueOrThrow({
      where: { email: "owner@example.test" },
    });
    await send("DELETE", `/students/${owner.id}`, { confirm: "DELETE" }, 404);

    const student = await runtime.db.user.create({
      data: { name: "C", email: "c@example.test", kind: "STUDENT" },
    });
    const creator = await runtime.db.creator.create({
      data: { name: "Channel", code: "CHANNEL", userId: student.id },
    });
    await send("DELETE", `/students/${student.id}`, { confirm: "DELETE" }, 409);
    await runtime.db.creator.delete({ where: { id: creator.id } });

    await runtime.db.user.update({ where: { id: owner.id }, data: { role: null } });
    await runtime.redis.flushdb();
    try {
      await send("DELETE", `/students/${student.id}`, { confirm: "DELETE" }, 403);
    } finally {
      await runtime.db.user.update({ where: { id: owner.id }, data: { role: "admin" } });
      await runtime.redis.flushdb();
    }
    expect(await runtime.db.user.count({ where: { id: student.id } })).toBe(1);
  });
});
