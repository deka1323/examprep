import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";

beforeAll(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, pipeline_runs, llm_usage, app_config, audit_logs RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  const run = await runtime.db.pipelineRun.create({ data: { flow: "fill-gaps", trigger: "test" } });
  const usage = {
    runId: run.id,
    model: "claude-opus-5-5",
    purpose: "t",
    inputTokens: 1,
    outputTokens: 1,
  };
  await runtime.db.llmUsage.createMany({
    data: [
      { ...usage, costUsd: 1.5 },
      { ...usage, costUsd: 0.75, isBatch: true },
      // Last month: counts for neither today nor this month.
      { ...usage, costUsd: 9, createdAt: new Date(Date.now() - 40 * 86_400_000) },
    ],
  });
});

afterAll(async () => {
  await runtime.close();
});

const get = async () =>
  (await (
    await jsonRequest(runtime, "GET", "/admin/v1/engine-budget", undefined, cookie)
  ).json()) as Record<string, unknown>;
const put = (body: unknown) => jsonRequest(runtime, "PUT", "/admin/v1/engine-budget", body, cookie);

describe("engine spending caps", () => {
  it("shows the defaults and what has been spent today and this month", async () => {
    expect(await get()).toEqual({
      dailyUsd: 20,
      monthlyUsd: 300,
      isDefault: true,
      spentTodayUsd: 2.25,
      spentThisMonthUsd: 2.25,
      batchSpentThisMonthUsd: 0.75,
    });
  });

  it("saves new caps, audited, and refuses a daily cap above the monthly one", async () => {
    expect((await put({ dailyUsd: 8, monthlyUsd: 150 })).status).toBe(200);
    expect(await get()).toMatchObject({ dailyUsd: 8, monthlyUsd: 150, isDefault: false });
    const row = await runtime.db.appConfig.findUniqueOrThrow({ where: { key: "engine.budget" } });
    expect(row.value).toEqual({ dailyUsd: 8, monthlyUsd: 150 });
    expect(await runtime.db.auditLog.count({ where: { action: "engine_budget.update" } })).toBe(1);

    expect((await put({ dailyUsd: 200, monthlyUsd: 150 })).status).toBe(400);
    expect((await put({ dailyUsd: 0, monthlyUsd: 150 })).status).toBe(400);
    expect((await put({ dailyUsd: 5 })).status).toBe(400);
    expect(await get()).toMatchObject({ dailyUsd: 8, monthlyUsd: 150 });
  });
});
