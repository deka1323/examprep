import { Prisma } from "@examprep/db";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

/**
 * The content engine's jobs, as the admin controls them: each runs on its schedule or only when
 * started by hand, and any can be started now. Schedules are saved in app_config ("engine.jobs")
 * and the engine keeps Prefect in step with them (pipeline/src/examprep_engine/control.py);
 * "run now" adds a row to engine_job_requests that the engine starts within a minute.
 *
 * `defaultCron` mirrors config.py (India time): keep the two in step, as with SCHEDULED_JOBS in
 * control.py. The engine also reports its own defaults in app_config ("engine.status").
 */
export const ENGINE_JOBS = [
  {
    id: "fill-gaps",
    name: "Write new questions",
    description:
      "Writes questions for the 10 topics furthest below their target (up to 10 each) and sends them to the review queue.",
    defaultCron: "15 1 * * *",
    usesModel: true,
  },
  {
    id: "watch-sources",
    name: "Check sources",
    description:
      "Reads new documents on your sources: exam notices become date updates to approve; textbooks and news become facts to check.",
    defaultCron: "0 6,12,18 * * *",
    usesModel: true,
  },
  {
    id: "current-affairs",
    name: "Current-affairs questions",
    description: "Writes questions from news facts verified in the last week.",
    defaultCron: "0 7 * * *",
    usesModel: true,
  },
  {
    id: "daily-quizzes",
    name: "Daily quizzes",
    description:
      "Builds today's quiz for every active paper from published questions, never repeating.",
    defaultCron: "0 5 * * *",
    usesModel: false,
  },
  {
    id: "import-pyqs",
    name: "Import previous-year papers",
    description:
      "Reads queued past papers into the review queue; general-knowledge answers from official keys become verified facts.",
    defaultCron: "*/30 * * * *",
    usesModel: true,
  },
  {
    id: "import-references",
    name: "Import reference questions",
    description:
      "Reads queued reference-library sources: style examples for the writer, never shown to students.",
    defaultCron: "15,45 * * * *",
    usesModel: true,
  },
  {
    id: "embed-questions",
    name: "Duplicate fingerprints",
    description:
      "Gives every question a meaning fingerprint (Voyage) so near-duplicates are caught.",
    defaultCron: "20 * * * *",
    usesModel: false,
  },
  {
    id: "calibrate-questions",
    name: "Calibrate questions",
    description:
      "Works out real difficulty from students' answers and flags questions whose key looks wrong.",
    defaultCron: "30 0 * * *",
    usesModel: false,
  },
  {
    id: "write-encouragement",
    name: "Tips and reminders",
    description: "Drafts new tips, motivation and reminders for your approval.",
    defaultCron: "30 5 * * 0",
    usesModel: true,
  },
] as const;

export type EngineJobId = (typeof ENGINE_JOBS)[number]["id"];
const JOBS_KEY = "engine.jobs";
const STATUS_KEY = "engine.status";
/** The engine checks in every half minute; after this long it's reported as not running. */
const STALE_MS = 3 * 60_000;

const FIELD_RANGES: Array<[number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/** A five-field cron in numbers: lists, ranges, steps and "*" (no names). */
export function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, index) => {
    const [min, max] = FIELD_RANGES[index]!;
    return field.split(",").every((item) => {
      const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
      if (!match) return false;
      const [, , from, to, step] = match;
      if (step !== undefined && Number(step) < 1) return false;
      if (from === undefined) return true;
      const start = Number(from);
      const end = to === undefined ? start : Number(to);
      return start >= min && end <= max && start <= end;
    });
  });
}

const savedJob = z.object({ scheduled: z.boolean(), cron: z.string() });
const schedule = z
  .object({
    scheduled: z.boolean(),
    cron: z
      .string()
      .trim()
      .refine(isValidCron, "use five fields: minute hour day-of-month month day-of-week"),
  })
  .strict();
const runNow = z.object({ batch: z.boolean().optional() }).strict();
const engineStatus = z.object({
  seenAt: z.string(),
  schedulesAllowed: z.boolean(),
  timezone: z.string(),
});

function savedJobs(value: unknown): Record<string, z.infer<typeof savedJob>> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, z.infer<typeof savedJob>> = {};
  for (const [job, entry] of Object.entries(value)) {
    const parsed = savedJob.safeParse(entry);
    if (parsed.success) out[job] = parsed.data;
  }
  return out;
}

const jobById = (id: string) => ENGINE_JOBS.find((job) => job.id === id);

export function registerEngineJobs(app: AdminApp, { db }: AdminDeps) {
  app.get("/engine-jobs", async (c) => {
    const ids = ENGINE_JOBS.map((job) => job.id);
    const [config, status, lastRuns, requests] = await Promise.all([
      db.appConfig.findUnique({ where: { key: JOBS_KEY } }),
      db.appConfig.findUnique({ where: { key: STATUS_KEY } }),
      db.$queryRaw<
        Array<{
          flow: string;
          id: string;
          status: string;
          trigger: string;
          created_at: Date;
          finished_at: Date | null;
          cost_usd: string;
          stopped_by: string | null;
        }>
      >`SELECT DISTINCT ON (flow) flow, id::text, status::text, trigger, created_at, finished_at,
               cost_usd::text, stats->>'stoppedBy' AS stopped_by
          FROM pipeline_runs WHERE flow IN (${Prisma.join(ids)})
         ORDER BY flow, created_at DESC`,
      db.$queryRaw<
        Array<{ job: string; id: string; status: string; created_at: Date; error: string | null }>
      >`SELECT DISTINCT ON (job) job, id::text, status::text, created_at, error
          FROM engine_job_requests WHERE job IN (${Prisma.join(ids)})
         ORDER BY job, created_at DESC`,
    ]);
    const saved = savedJobs(config?.value);
    const engine = engineStatus.safeParse(status?.value);
    const runByJob = new Map(lastRuns.map((run) => [run.flow, run]));
    const requestByJob = new Map(requests.map((request) => [request.job, request]));
    return c.json({
      engine: engine.success
        ? {
            ...engine.data,
            isRunning: Date.now() - Date.parse(engine.data.seenAt) < STALE_MS,
          }
        : null,
      jobs: ENGINE_JOBS.map((job) => {
        const choice = saved[job.id];
        const run = runByJob.get(job.id);
        const request = requestByJob.get(job.id);
        return {
          ...job,
          scheduled: choice?.scheduled ?? true,
          cron: choice?.cron ?? job.defaultCron,
          isDefault: !choice,
          lastRun: run
            ? {
                id: run.id,
                status: run.status,
                trigger: run.trigger,
                createdAt: run.created_at,
                finishedAt: run.finished_at,
                costUsd: Number(run.cost_usd),
                stoppedBy: run.stopped_by,
              }
            : null,
          lastRequest: request
            ? {
                id: request.id,
                status: request.status,
                createdAt: request.created_at,
                error: request.error,
              }
            : null,
        };
      }),
    });
  });

  app.put("/engine-jobs/:job", async (c) => {
    const job = jobById(c.req.param("job"));
    if (!job) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, schedule);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: JOBS_KEY } });
      const jobs = { ...savedJobs(before?.value), [job.id]: body.data };
      await tx.appConfig.upsert({
        where: { key: JOBS_KEY },
        create: {
          key: JOBS_KEY,
          value: jobs,
          description: "Content engine job schedules (cron, India time) and manual-only switches",
          updatedById: staff.id,
        },
        update: { value: jobs, version: { increment: 1 }, updatedById: staff.id },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "engine_job.schedule",
        entity: "app_config",
        entityId: job.id,
        before: savedJobs(before?.value)[job.id] ?? { scheduled: true, cron: job.defaultCron },
        after: body.data,
      });
    });
    return c.json({ ok: true });
  });

  app.post("/engine-jobs/:job/run", async (c) => {
    const job = jobById(c.req.param("job"));
    if (!job) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, runNow);
    if (!body.ok) return body.response;
    const staff = c.get("staff");
    const waiting = await db.engineJobRequest.findFirst({
      where: { job: job.id, status: "PENDING" },
    });
    if (waiting) {
      return c.json(
        { error: "ALREADY_REQUESTED", message: "this job is already waiting to start" },
        409,
      );
    }
    const request = await db.$transaction(async (tx) => {
      const created = await tx.engineJobRequest.create({
        data: {
          job: job.id,
          parameters: body.data.batch ? { batch: true } : Prisma.DbNull,
          requestedById: staff.id,
        },
      });
      await audit(tx, {
        actorId: staff.id,
        action: "engine_job.run",
        entity: "engine_job_requests",
        entityId: created.id,
        after: { job: job.id, batch: body.data.batch ?? false },
      });
      return created;
    });
    return c.json({ id: request.id }, 201);
  });
}
