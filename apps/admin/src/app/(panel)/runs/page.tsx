"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, When } from "@/components/display";
import { EngineBudgetCard } from "@/components/engine-budget";
import { Modal } from "@/components/modal";
import { Badge, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { PipelineRun } from "@/lib/types";

const tone = {
  SUCCEEDED: "good",
  FAILED: "bad",
  RUNNING: "warn",
  QUEUED: "neutral",
  CANCELLED: "neutral",
} as const;

function duration(run: PipelineRun) {
  if (!run.startedAt || !run.finishedAt) return null;
  return Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000);
}
const durationText = (seconds: number | null) =>
  seconds === null ? "—" : seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)} min`;

/** Why a run stopped early, when it did (a budget or a spending cap). */
const stoppedBy = (run: PipelineRun) =>
  typeof run.stats?.stoppedBy === "string" ? run.stats.stoppedBy : null;
const isBatch = (run: PipelineRun) => run.parameters?.batch === true;

const col = columnHelper<PipelineRun>();

export default function RunsPage() {
  const runs = useQuery({
    queryKey: ["runs"],
    queryFn: () => api<PipelineRun[]>("/pipeline-runs"),
    refetchInterval: (query) =>
      query.state.data?.some((run) => run.status === "RUNNING") ? 5_000 : 60_000,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => runs.data ?? [], [runs.data]);
  const selected = rows.find((r) => r.id === openId) ?? null;
  const cost = rows.reduce((n, r) => n + r.costUsd, 0);

  const columns = useMemo<DataTableColumn<PipelineRun>[]>(
    () => [
      col.accessor("flow", {
        header: "Job",
        meta: { filter: "select", alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      col.accessor((r) => (stoppedBy(r) ? "STOPPED" : r.status), {
        id: "status",
        header: "Result",
        meta: {
          filter: "select",
          filterOptions: [
            { value: "SUCCEEDED", label: "Succeeded" },
            { value: "STOPPED", label: "Stopped by a limit" },
            { value: "FAILED", label: "Failed" },
            { value: "RUNNING", label: "Running" },
            { value: "QUEUED", label: "Queued" },
            { value: "CANCELLED", label: "Cancelled" },
          ],
        },
        cell: ({ row }) =>
          stoppedBy(row.original) ? (
            <Badge tone="warn">stopped by a limit</Badge>
          ) : (
            <Badge tone={tone[row.original.status]}>{row.original.status.toLowerCase()}</Badge>
          ),
      }),
      col.accessor("trigger", { header: "Started by", meta: { filter: "select" } }),
      col.accessor((r) => (isBatch(r) ? "Batch" : "Direct"), {
        id: "mode",
        header: "Calls",
        meta: { filter: "select" },
        cell: ({ getValue }) =>
          getValue() === "Batch" ? (
            <Badge tone="good">batch (½ price)</Badge>
          ) : (
            <Badge>direct</Badge>
          ),
      }),
      col.accessor("createdAt", {
        header: "When",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
      col.accessor(duration, {
        id: "duration",
        header: "Took",
        meta: { align: "end" },
        cell: ({ getValue }) => durationText(getValue()),
      }),
      col.accessor((r) => r._count.drafts, {
        id: "drafts",
        header: "Drafts",
        meta: { align: "end" },
      }),
      col.accessor("costUsd", {
        header: "Cost",
        meta: { align: "end", csv: (v) => Number(v).toFixed(4) },
        cell: ({ getValue }) => `$${getValue().toFixed(4)}`,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Engine runs"
        description="Every content-engine run: what it did, what it cost, and why it stopped. Open a run for its full result."
      />
      <EngineBudgetCard />
      <StatStrip
        items={[
          { label: "Runs shown", value: rows.length, hint: "the latest 100" },
          {
            label: "Failed",
            value: rows.filter((r) => r.status === "FAILED").length,
            hint: "needs a look",
            tone: rows.some((r) => r.status === "FAILED") ? "bad" : undefined,
          },
          {
            label: "Stopped by a limit",
            value: rows.filter((r) => stoppedBy(r)).length,
            hint: "budget or spending cap",
            tone: rows.some((r) => stoppedBy(r)) ? "warn" : undefined,
          },
          {
            label: "Batch runs",
            value: rows.filter(isBatch).length,
            hint: "at half price",
            tone: "good",
          },
          { label: "Cost of these runs", value: `$${cost.toFixed(2)}`, hint: "model calls only" },
        ]}
      />
      <DataTable
        tableId="runs"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        onRowClick={(r) => setOpenId(r.id)}
        rowLabel={(r) => `${r.flow} run`}
        initialSorting={[{ id: "createdAt", desc: true }]}
        searchPlaceholder="Search runs"
        isLoading={runs.isLoading}
        error={runs.error}
        onRetry={() => void runs.refetch()}
        exportName="engine-runs"
        empty={{
          title: "No runs yet",
          description: "Runs appear here once the content engine starts.",
        }}
      />
      {selected ? (
        <Modal
          title={selected.flow}
          subtitle={new Date(selected.createdAt).toLocaleString()}
          badges={
            stoppedBy(selected) ? (
              <Badge tone="warn">stopped by a limit</Badge>
            ) : (
              <Badge tone={tone[selected.status]}>{selected.status.toLowerCase()}</Badge>
            )
          }
          onClose={() => setOpenId(null)}
        >
          <Section title="Summary">
            <Details
              columns={4}
              items={[
                { label: "Started by", value: selected.trigger },
                { label: "Calls", value: isBatch(selected) ? "Batch (half price)" : "Direct" },
                { label: "Took", value: durationText(duration(selected)) },
                { label: "Cost", value: `$${selected.costUsd.toFixed(4)}` },
                { label: "Drafts written", value: selected._count.drafts },
              ]}
            />
          </Section>
          {stoppedBy(selected) ? (
            <p className="mb-4 rounded-lg bg-caution-surface px-3 py-2 text-sm text-caution">
              {stoppedBy(selected)}. Work already saved is kept; the next run carries on.
            </p>
          ) : null}
          {selected.error ? (
            <Section title="Error">
              <pre className="overflow-x-auto rounded-lg bg-wrong-surface p-3 text-xs whitespace-pre-wrap text-wrong">
                {selected.error}
              </pre>
            </Section>
          ) : null}
          {selected.parameters && Object.keys(selected.parameters).length ? (
            <Section title="Settings">
              <pre className="overflow-x-auto rounded-lg bg-surface-muted p-3 text-xs">
                {JSON.stringify(selected.parameters, null, 2)}
              </pre>
            </Section>
          ) : null}
          {selected.stats && Object.keys(selected.stats).length ? (
            <Section title="What it did">
              <pre className="overflow-x-auto rounded-lg bg-surface-muted p-3 text-xs">
                {JSON.stringify(selected.stats, null, 2)}
              </pre>
            </Section>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
