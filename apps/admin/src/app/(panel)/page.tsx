"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Card, ErrorNote, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { Overview } from "@/lib/types";

function Stat({
  label,
  value,
  href,
  note,
}: {
  label: string;
  value: string | number;
  href?: string;
  note?: string;
}) {
  const body = (
    <Card className="h-full p-4 transition-colors hover:bg-surface-muted/50">
      <p className="text-sm text-text-muted">{label}</p>
      <p className="mt-1 text-3xl font-bold tabular-nums">{value}</p>
      {note ? <p className="mt-1 text-xs text-text-muted">{note}</p> : null}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default function OverviewPage() {
  const overview = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/overview") });
  const data = overview.data;
  return (
    <>
      <PageHeader
        title="Overview"
        description="The state of the question bank and the content engine."
      />
      <ErrorNote error={overview.error} />
      {data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Waiting for review" value={data.drafts.NEEDS_REVIEW ?? 0} href="/review" />
          <Stat
            label="Published questions"
            value={data.questions.PUBLISHED ?? 0}
            note={`${data.questions.SUSPENDED ?? 0} suspended`}
          />
          <Stat label="Open reports from students" value={data.openReports} />
          <Stat
            label="Engine spend, last 24 h"
            value={`$${data.llmCostUsd24h.toFixed(2)}`}
            href="/runs"
            note={`${data.pipelineRuns24h.SUCCEEDED ?? 0} runs ok, ${data.pipelineRuns24h.FAILED ?? 0} failed`}
          />
          <Stat
            label="Auto-rejected drafts"
            value={data.drafts.REJECTED_AUTO ?? 0}
            href="/review"
          />
          <Stat label="Approved drafts" value={data.drafts.APPROVED ?? 0} />
          <Stat
            label="Flagged questions"
            value={data.questions.SUSPENDED ?? 0}
            href="/questions"
            note="suspended until you decide"
          />
          <Stat label="Tips to review" value={data.contentDrafts} href="/content" />
          <Stat label="Active exams" value={data.activeExams} href="/exams" />
          <Stat label="Active topics" value={data.activeTopics} href="/topics" />
        </div>
      ) : null}
    </>
  );
}
