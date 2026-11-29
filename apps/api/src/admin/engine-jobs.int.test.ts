import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";

beforeAll(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, pipeline_runs, app_config, audit_logs, engine_job_requests RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  await runtime.db.pipelineRun.create({
    data: {
      flow: "fill-gaps",
      trigger: "schedule",
      status: "SUCCEEDED",
      costUsd: 1.25,
      stats: { stoppedBy: "today's spending cap reached" },
    },
  });
});

afterAll(async () => {
  await runtime.close();
});

interface Job {
  id: string;
  scheduled: boolean;
  cron: string;
  defaultCron: string;
  isDefault: boolean;
  lastRun: { status: string; costUsd: number; stoppedBy: string | null } | null;
  lastRequest: { status: string } | null;
}
const list = async () =>
  (await (
    await jsonRequest(runtime, "GET", "/admin/v1/engine-jobs", undefined, cookie)
  ).json()) as {
    engine: { isRunning: boolean; schedulesAllowed: boolean } | null;
    jobs: Job[];
  };
const job = async (id: string) => (await list()).jobs.find((j) => j.id === id)!;

describe("engine jobs", () => {
  it("lists every job with its default schedule and last run", async () => {
    const body = await list();
    expect(body.engine).toBeNull(); // the engine hasn't checked in
    expect(body.jobs.map((j) => j.id)).toContain("watch-sources");
    const fill = body.jobs.find((j) => j.id === "fill-gaps")!;
    expect(fill).toMatchObject({ scheduled: true, cron: "15 1 * * *", isDefault: true });
    expect(fill.lastRun).toMatchObject({
      status: "SUCCEEDED",
      costUsd: 1.25,
      stoppedBy: "today's spending cap reached",
    });
  });

  it("saves a schedule or manual-only, audited, and refuses a bad cron", async () => {
    const put = (body: unknown) =>
      jsonRequest(runtime, "PUT", "/admin/v1/engine-jobs/fill-gaps", body, cookie);
    expect((await put({ scheduled: false, cron: "0 3 * * *" })).status).toBe(200);
    expect(await job("fill-gaps")).toMatchObject({
      scheduled: false,
      cron: "0 3 * * *",
      isDefault: false,
    });
    // Other jobs keep their defaults.
    expect(await job("watch-sources")).toMatchObject({ scheduled: true, isDefault: true });
    expect((await put({ scheduled: true, cron: "99 * * * *" })).status).toBe(400);
    expect(
      (
        await jsonRequest(
          runtime,
          "PUT",
          "/admin/v1/engine-jobs/no-such-job",
          { scheduled: true, cron: "0 3 * * *" },
          cookie,
        )
      ).status,
    ).toBe(404);
    const log = await runtime.db.auditLog.findFirst({ where: { action: "engine_job.schedule" } });
    expect(log).toMatchObject({
      entityId: "fill-gaps",
      before: { scheduled: true, cron: "15 1 * * *" },
      after: { scheduled: false, cron: "0 3 * * *" },
    });
  });

  it("queues a run once, with batch when asked", async () => {
    const run = (body: unknown) =>
      jsonRequest(runtime, "POST", "/admin/v1/engine-jobs/import-pyqs/run", body, cookie);
    expect((await run({ batch: true })).status).toBe(201);
    expect((await run({})).status).toBe(409); // already waiting
    const request = await runtime.db.engineJobRequest.findFirstOrThrow({
      where: { job: "import-pyqs" },
    });
    expect(request).toMatchObject({ status: "PENDING", parameters: { batch: true } });
    expect((await job("import-pyqs")).lastRequest).toMatchObject({ status: "PENDING" });
    expect(await runtime.db.auditLog.count({ where: { action: "engine_job.run" } })).toBe(1);
  });

  it("reports whether the engine is running", async () => {
    await runtime.db.appConfig.create({
      data: {
        key: "engine.status",
        value: {
          seenAt: new Date().toISOString(),
          schedulesAllowed: false,
          timezone: "Asia/Kolkata",
        },
      },
    });
    expect((await list()).engine).toMatchObject({ isRunning: true, schedulesAllowed: false });
  });
});
