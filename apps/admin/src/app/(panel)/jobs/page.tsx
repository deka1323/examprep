"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Play, PowerOff } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Toggle,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { EngineJob, EngineJobs } from "@/lib/types";

// ---- Cron in plain words, and the simple schedules the editor offers ---------------------------

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");
const isNumberList = (field: string) => /^\d+(,\d+)*$/.test(field);

/** "15 1 * * *" → "Every day at 01:15". Falls back to the cron itself for anything unusual. */
function describeCron(cron: string): string {
  const [minute, hour, dom, month, dow] = cron.trim().split(/\s+/);
  if (!minute || !hour || !dom || !month || !dow) return cron;
  if (dom !== "*" || month !== "*") return cron;
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step && hour === "*" && dow === "*") return `Every ${step[1]} minutes`;
  if (hour === "*" && dow === "*" && isNumberList(minute)) {
    const minutes = minute.split(",").map((m) => `:${pad(Number(m))}`);
    return minutes.length === 1
      ? `Every hour at ${minutes[0]}`
      : `Every hour at ${minutes.join(" and ")}`;
  }
  if (isNumberList(minute) && isNumberList(hour) && !minute.includes(",")) {
    const times = hour
      .split(",")
      .map((h) => `${pad(Number(h))}:${pad(Number(minute))}`)
      .join(", ");
    if (dow === "*") return `Every day at ${times}`;
    if (/^\d$/.test(dow)) return `Every ${DAYS[Number(dow) % 7]} at ${times}`;
  }
  return cron;
}

type Kind = "minutes" | "hourly" | "daily" | "weekly" | "custom";
interface Plan {
  kind: Kind;
  every: string;
  minute: string;
  time: string;
  day: string;
  custom: string;
}

/** The editor's starting point for a cron: the simple form when it fits, else custom. */
function planFor(cron: string): Plan {
  const plan: Plan = {
    kind: "custom",
    every: "30",
    minute: "0",
    time: "01:00",
    day: "0",
    custom: cron,
  };
  const [minute, hour, dom, month, dow] = cron.trim().split(/\s+/);
  if (dom !== "*" || month !== "*") return plan;
  const step = /^\*\/(\d+)$/.exec(minute ?? "");
  if (step && hour === "*" && dow === "*") return { ...plan, kind: "minutes", every: step[1]! };
  if (hour === "*" && dow === "*" && /^\d+$/.test(minute ?? ""))
    return { ...plan, kind: "hourly", minute: minute! };
  if (/^\d+$/.test(minute ?? "") && /^\d+$/.test(hour ?? "")) {
    const time = `${pad(Number(hour))}:${pad(Number(minute))}`;
    if (dow === "*") return { ...plan, kind: "daily", time };
    if (/^\d$/.test(dow ?? ""))
      return { ...plan, kind: "weekly", time, day: String(Number(dow) % 7) };
  }
  return plan;
}

function cronFor(plan: Plan): string {
  const [h, m] = plan.time.split(":").map(Number);
  switch (plan.kind) {
    case "minutes":
      return `*/${plan.every} * * * *`;
    case "hourly":
      return `${Number(plan.minute)} * * * *`;
    case "daily":
      return `${m ?? 0} ${h ?? 0} * * *`;
    case "weekly":
      return `${m ?? 0} ${h ?? 0} * * ${plan.day}`;
    case "custom":
      return plan.custom.trim();
  }
}

// ---- Page ---------------------------------------------------------------------------------------

const RUN_TONE = {
  SUCCEEDED: "good",
  FAILED: "bad",
  RUNNING: "warn",
  QUEUED: "neutral",
  CANCELLED: "neutral",
} as const;
const TRIGGER_LABEL: Record<string, string> = {
  schedule: "on schedule",
  admin: "run now",
  cli: "by hand",
};

function LastRun({ job }: { job: EngineJob }) {
  const run = job.lastRun;
  if (!run) return <span className="text-text-muted">never</span>;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5">
        {run.stoppedBy ? (
          <Badge tone="warn">stopped by a limit</Badge>
        ) : (
          <Badge tone={RUN_TONE[run.status]}>{run.status.toLowerCase()}</Badge>
        )}
        <When value={run.createdAt} />
      </span>
      <span className="text-xs text-text-muted">
        {TRIGGER_LABEL[run.trigger] ?? run.trigger} · ${run.costUsd.toFixed(2)}
      </span>
    </div>
  );
}

const col = columnHelper<EngineJob>();

export default function JobsPage() {
  const queryClient = useQueryClient();
  const jobs = useQuery({
    queryKey: ["engine-jobs"],
    queryFn: () => api<EngineJobs>("/engine-jobs"),
    // Keep "waiting to start" and the engine's status fresh.
    refetchInterval: (query) =>
      query.state.data?.jobs.some((j) => j.lastRequest?.status === "PENDING") ? 10_000 : 60_000,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["engine-jobs"] });
  const save = useMutation({
    mutationFn: ({ id, scheduled, cron }: { id: string; scheduled: boolean; cron: string }) =>
      api(`/engine-jobs/${id}`, { method: "PUT", body: { scheduled, cron } }),
    onSuccess: refresh,
  });
  const run = useMutation({
    mutationFn: ({ id, batch }: { id: string; batch: boolean }) =>
      api(`/engine-jobs/${id}/run`, { method: "POST", body: batch ? { batch } : {} }),
    onSuccess: refresh,
  });
  const rows = useMemo(() => jobs.data?.jobs ?? [], [jobs.data]);
  const engine = jobs.data?.engine ?? null;
  const selected = rows.find((j) => j.id === openId) ?? null;
  const waiting = (job: EngineJob) => job.lastRequest?.status === "PENDING";

  const columns = useMemo<DataTableColumn<EngineJob>[]>(
    () => [
      col.accessor("name", {
        header: "Job",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="max-w-sm min-w-56">
            <p className="font-semibold">{row.original.name}</p>
            <p className="line-clamp-2 text-xs text-text-muted">{row.original.description}</p>
          </div>
        ),
      }),
      col.accessor((j) => (j.scheduled ? "On schedule" : "Manual only"), {
        id: "mode",
        header: "Runs",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Toggle
              checked={row.original.scheduled}
              label={`${row.original.name} on schedule`}
              disabled={save.isPending}
              onChange={(scheduled) =>
                save.mutate({ id: row.original.id, scheduled, cron: row.original.cron })
              }
            />
            <span className="text-sm whitespace-nowrap">
              {row.original.scheduled ? "on schedule" : "manual only"}
            </span>
          </div>
        ),
      }),
      col.accessor((j) => describeCron(j.cron), {
        id: "schedule",
        header: "Schedule (India time)",
        cell: ({ row }) => (
          <div className={cx(!row.original.scheduled && "opacity-50")}>
            <p className="text-sm">{describeCron(row.original.cron)}</p>
            <p className="font-mono text-xs text-text-muted">
              {row.original.cron}
              {row.original.cron !== row.original.defaultCron ? " · changed" : ""}
            </p>
          </div>
        ),
      }),
      col.accessor((j) => (j.usesModel ? "Uses AI" : "No AI cost"), {
        id: "cost",
        header: "Cost",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.usesModel ? <Badge tone="warn">uses AI</Badge> : <Badge>no AI cost</Badge>,
      }),
      col.accessor((j) => j.lastRun?.createdAt ?? "", {
        id: "lastRun",
        header: "Last run",
        cell: ({ row }) => <LastRun job={row.original} />,
      }),
      col.display({
        id: "action",
        header: "",
        meta: { label: "Run now", align: "end" },
        cell: ({ row }) =>
          waiting(row.original) ? (
            <Badge tone="accent">waiting to start</Badge>
          ) : (
            <Button
              className="h-8"
              disabled={run.isPending}
              onClick={(event) => {
                event.stopPropagation();
                run.mutate({ id: row.original.id, batch: false });
              }}
            >
              <Play size={14} aria-hidden /> Run now
            </Button>
          ),
      }),
    ],
    [save, run],
  );

  const scheduledCount = rows.filter((j) => j.scheduled).length;
  const failed = rows.filter(
    (j) => j.lastRun?.status === "FAILED" || j.lastRequest?.status === "FAILED",
  );

  return (
    <>
      <PageHeader
        title="Engine jobs"
        description="What the content engine does on its own, and when. Switch a job to manual only to stop it running on a schedule; start any job now from here. Every run is recorded under Engine runs and stops at your spending limits."
      />
      <EngineStatus engine={engine} />
      <StatStrip
        items={[
          { label: "On schedule", value: scheduledCount, hint: "run by themselves", tone: "good" },
          {
            label: "Manual only",
            value: rows.length - scheduledCount,
            hint: "run when you start them",
          },
          {
            label: "Waiting to start",
            value: rows.filter(waiting).length,
            hint: "picked up within a minute",
          },
          {
            label: "Last run failed",
            value: failed.length,
            hint: "open the job to see why",
            tone: failed.length ? "bad" : undefined,
          },
        ]}
      />
      <ErrorNote error={save.error ?? run.error} />
      <DataTable
        tableId="engine-jobs"
        columns={columns}
        data={rows}
        getRowId={(j) => j.id}
        onRowClick={(j) => setOpenId(j.id)}
        rowLabel={(j) => j.name}
        searchPlaceholder="Search jobs"
        isLoading={jobs.isLoading}
        error={jobs.error}
        onRetry={() => void jobs.refetch()}
        pageSizes={[25, 50]}
      />
      {selected ? (
        <JobModal
          key={selected.id}
          job={selected}
          engineRunning={engine?.isRunning ?? false}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function EngineStatus({ engine }: { engine: EngineJobs["engine"] }) {
  if (!engine || !engine.isRunning)
    return (
      <p className="mb-4 flex items-start gap-2 rounded-lg bg-caution-surface px-3 py-2 text-sm text-caution">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span>
          The engine isn&apos;t running
          {engine ? (
            <>
              {" "}
              (last seen <When value={engine.seenAt} />)
            </>
          ) : null}
          . Schedule changes and &ldquo;run now&rdquo; requests are saved and take effect when it
          starts.
        </span>
      </p>
    );
  if (!engine.schedulesAllowed)
    return (
      <p className="mb-4 flex items-start gap-2 rounded-lg bg-surface-muted px-3 py-2 text-sm">
        <PowerOff size={16} className="mt-0.5 shrink-0 text-text-muted" aria-hidden />
        <span>
          Schedules are switched off on this server (ENGINE_SCHEDULES), so no job runs by itself
          here. &ldquo;Run now&rdquo; still works. On the live server they follow the choices below.
        </span>
      </p>
    );
  return (
    <p className="mb-4 flex items-center gap-2 rounded-lg bg-correct-surface px-3 py-2 text-sm text-correct">
      <CheckCircle2 size={16} aria-hidden />
      The engine is running and following these schedules.
    </p>
  );
}

function JobModal({
  job,
  engineRunning,
  onClose,
}: {
  job: EngineJob;
  engineRunning: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [scheduled, setScheduled] = useState(job.scheduled);
  const [plan, setPlan] = useState<Plan>(() => planFor(job.cron));
  const [batch, setBatch] = useState(false);
  const cron = cronFor(plan);
  const changed = scheduled !== job.scheduled || cron !== job.cron;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["engine-jobs"] });
  const save = useMutation({
    mutationFn: (body: { scheduled: boolean; cron: string }) =>
      api(`/engine-jobs/${job.id}`, { method: "PUT", body }),
    onSuccess: refresh,
  });
  const run = useMutation({
    mutationFn: () =>
      api(`/engine-jobs/${job.id}/run`, { method: "POST", body: batch ? { batch } : {} }),
    onSuccess: refresh,
  });
  const set = (patch: Partial<Plan>) => setPlan({ ...plan, ...patch });
  const waiting = job.lastRequest?.status === "PENDING";

  return (
    <Modal
      title={job.name}
      subtitle={job.description}
      badges={
        <Badge tone={job.scheduled ? "good" : "neutral"}>
          {job.scheduled ? "on schedule" : "manual only"}
        </Badge>
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error} />
          <Button
            variant="ghost"
            disabled={save.isPending || (job.cron === job.defaultCron && job.scheduled)}
            onClick={() => {
              setScheduled(true);
              setPlan(planFor(job.defaultCron));
              save.mutate({ scheduled: true, cron: job.defaultCron });
            }}
          >
            Reset to default
          </Button>
          <Button
            variant="primary"
            disabled={!changed || save.isPending}
            onClick={() => save.mutate({ scheduled, cron })}
          >
            Save schedule
          </Button>
        </>
      }
    >
      <Section title="When it runs" description="India time.">
        <div className="mb-4 flex gap-2" role="radiogroup" aria-label="Runs">
          {(
            [
              [true, "On a schedule"],
              [false, "Only when I start it"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={label}
              role="radio"
              aria-checked={scheduled === value}
              variant={scheduled === value ? "primary" : "secondary"}
              onClick={() => setScheduled(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <fieldset
          disabled={!scheduled}
          className={cx("grid gap-3 sm:grid-cols-3", !scheduled && "opacity-50")}
        >
          <label>
            <Label>Repeat</Label>
            <Select value={plan.kind} onChange={(e) => set({ kind: e.target.value as Kind })}>
              <option value="minutes">Every few minutes</option>
              <option value="hourly">Every hour</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="custom">Custom (cron)</option>
            </Select>
          </label>
          {plan.kind === "minutes" ? (
            <label>
              <Label>Every</Label>
              <Select value={plan.every} onChange={(e) => set({ every: e.target.value })}>
                {["5", "10", "15", "20", "30"].map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {plan.kind === "hourly" ? (
            <label>
              <Label>At minute</Label>
              <Input
                type="number"
                min={0}
                max={59}
                value={plan.minute}
                onChange={(e) => set({ minute: e.target.value })}
              />
            </label>
          ) : null}
          {plan.kind === "weekly" ? (
            <label>
              <Label>On</Label>
              <Select value={plan.day} onChange={(e) => set({ day: e.target.value })}>
                {DAYS.map((day, index) => (
                  <option key={day} value={String(index)}>
                    {day}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {plan.kind === "daily" || plan.kind === "weekly" ? (
            <label>
              <Label>At</Label>
              <Input
                type="time"
                value={plan.time}
                onChange={(e) => e.target.value && set({ time: e.target.value })}
              />
            </label>
          ) : null}
          {plan.kind === "custom" ? (
            <label className="sm:col-span-2">
              <Label hint="minute hour day month weekday">Cron</Label>
              <Input
                className="font-mono"
                value={plan.custom}
                onChange={(e) => set({ custom: e.target.value })}
              />
            </label>
          ) : null}
        </fieldset>
        <p className="mt-3 text-sm">
          {scheduled ? (
            <>
              Runs: <strong>{describeCron(cron)}</strong>{" "}
              <span className="font-mono text-xs text-text-muted">({cron})</span>
            </>
          ) : (
            <span className="text-text-muted">
              Runs only when you start it. Its schedule ({describeCron(cron)}) is kept for when you
              switch it back on.
            </span>
          )}
        </p>
        <p className="mt-1 text-xs text-text-muted">Default: {describeCron(job.defaultCron)}</p>
      </Section>

      <Section title="Run it now">
        {waiting ? (
          <p className="text-sm">
            <Badge tone="accent">waiting to start</Badge>{" "}
            <span className="text-text-muted">
              requested <When value={job.lastRequest!.createdAt} />
              {engineRunning
                ? "; the engine picks it up within a minute."
                : "; starts when the engine runs."}
            </span>
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={run.isPending} onClick={() => run.mutate()}>
              <Play size={15} aria-hidden /> Run now
            </Button>
            {job.usesModel ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={batch}
                  onChange={(e) => setBatch(e.target.checked)}
                />
                Half price (batch): slower, each AI step can take minutes or longer
              </label>
            ) : null}
          </div>
        )}
        {job.lastRequest?.status === "FAILED" ? (
          <p className="mt-2 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
            The last &ldquo;run now&rdquo; couldn&apos;t start: {job.lastRequest.error}
          </p>
        ) : null}
        <ErrorNote error={run.error} />
      </Section>

      <Section title="Last run">
        {job.lastRun ? (
          <>
            <Details
              columns={4}
              items={[
                { label: "Result", value: <LastRun job={job} /> },
                { label: "Finished", value: <When value={job.lastRun.finishedAt} /> },
                { label: "Cost", value: `$${job.lastRun.costUsd.toFixed(4)}` },
                {
                  label: "Started",
                  value: TRIGGER_LABEL[job.lastRun.trigger] ?? job.lastRun.trigger,
                },
              ]}
            />
            {job.lastRun.stoppedBy ? (
              <p className="mt-2 text-sm text-caution">{job.lastRun.stoppedBy}.</p>
            ) : null}
            <Link href="/runs" className="mt-2 inline-block text-sm text-accent">
              All runs →
            </Link>
          </>
        ) : (
          <p className="text-sm text-text-muted">It hasn&apos;t run yet.</p>
        )}
      </Section>
    </Modal>
  );
}
