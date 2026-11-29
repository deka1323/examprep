import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

/**
 * What the content engine may spend on model calls, across all its runs, per India-time day and
 * month. Stored in app_config ("engine.budget"); every engine run reads it before starting and
 * stops when a cap is reached. Until an admin sets caps the engine uses these defaults: keep
 * them in step with daily_budget_usd / monthly_budget_usd in pipeline/src/examprep_engine/config.py.
 */
export const DEFAULT_ENGINE_BUDGET = { dailyUsd: 20, monthlyUsd: 300 };
const KEY = "engine.budget";

const budget = z
  .object({
    dailyUsd: z.number().positive().max(10_000),
    monthlyUsd: z.number().positive().max(100_000),
  })
  .strict()
  .refine((value) => value.dailyUsd <= value.monthlyUsd, {
    message: "the daily cap can't be more than the monthly cap",
    path: ["dailyUsd"],
  });

export function registerEngineBudget(app: AdminApp, { db }: AdminDeps) {
  app.get("/engine-budget", async (c) => {
    const [row, spent] = await Promise.all([
      db.appConfig.findUnique({ where: { key: KEY } }),
      db.$queryRaw<Array<{ today: string; month: string; batch_month: string }>>`
        SELECT
          coalesce(sum(cost_usd) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'), 0)::text AS today,
          coalesce(sum(cost_usd), 0)::text AS month,
          coalesce(sum(cost_usd) FILTER (WHERE is_batch), 0)::text AS batch_month
          FROM llm_usage
         WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`,
    ]);
    const saved = budget.safeParse(row?.value);
    const caps = saved.success ? saved.data : DEFAULT_ENGINE_BUDGET;
    return c.json({
      ...caps,
      isDefault: !saved.success,
      spentTodayUsd: Number(spent[0]?.today ?? 0),
      spentThisMonthUsd: Number(spent[0]?.month ?? 0),
      batchSpentThisMonthUsd: Number(spent[0]?.batch_month ?? 0),
    });
  });

  app.put("/engine-budget", async (c) => {
    const body = await readBody(c, budget);
    if (!body.ok) return body.response;
    await db.$transaction(async (tx) => {
      const before = await tx.appConfig.findUnique({ where: { key: KEY } });
      await tx.appConfig.upsert({
        where: { key: KEY },
        create: {
          key: KEY,
          value: body.data,
          description: "Content engine spending caps (US$ per India-time day and month)",
          updatedById: c.get("staff").id,
        },
        update: { value: body.data, version: { increment: 1 }, updatedById: c.get("staff").id },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "engine_budget.update",
        entity: "app_config",
        before: before?.value ?? null,
        after: body.data,
      });
    });
    return c.json({ ok: true });
  });
}
