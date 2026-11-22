"use client";

import { useQuery } from "@tanstack/react-query";

import { Badge, Card, EmptyState, ErrorNote, PageHeader } from "@/components/ui";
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
  if (!run.startedAt || !run.finishedAt) return "—";
  const seconds = Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000);
  return seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export default function RunsPage() {
  const runs = useQuery({
    queryKey: ["runs"],
    queryFn: () => api<PipelineRun[]>("/pipeline-runs"),
    refetchInterval: (query) =>
      query.state.data?.some((run) => run.status === "RUNNING") ? 5_000 : 60_000,
  });
  return (
    <>
      <PageHeader
        title="Engine runs"
        description="Every content-engine run: what it did, what it cost, and why it stopped."
      />
      <ErrorNote error={runs.error} />
      {runs.data?.length === 0 ? (
        <EmptyState title="No runs yet">
          Runs appear here once the content engine starts.
        </EmptyState>
      ) : null}
      <div className="space-y-2">
        {runs.data?.map((run) => (
          <Card key={run.id} className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={tone[run.status]}>{run.status.toLowerCase()}</Badge>
              <span className="font-semibold">{run.flow}</span>
              <span className="text-sm text-text-muted">
                {run.trigger} · {new Date(run.createdAt).toLocaleString()} · {duration(run)}
              </span>
              <span className="ml-auto text-sm tabular-nums">
                {run._count.drafts} drafts · ${run.costUsd.toFixed(4)}
              </span>
            </div>
            {run.error ? (
              <pre className="mt-3 overflow-x-auto rounded-lg bg-wrong-surface p-3 text-xs whitespace-pre-wrap text-wrong">
                {run.error}
              </pre>
            ) : null}
            {run.stats && Object.keys(run.stats).length ? (
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-text-muted">Details</summary>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-surface-muted p-3 text-xs">
                  {JSON.stringify(run.stats, null, 2)}
                </pre>
              </details>
            ) : null}
          </Card>
        ))}
      </div>
    </>
  );
}
