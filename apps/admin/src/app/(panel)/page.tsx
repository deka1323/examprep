"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FileQuestion,
  GraduationCap,
  MessageSquareWarning,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Progress, Section, StatStrip } from "@/components/display";
import { useEngineBudget } from "@/components/engine-budget";
import { Badge, Card, ErrorNote, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { FactTopic, Overview, Proposal, PyqImport } from "@/lib/types";

interface Todo {
  count: number;
  title: string;
  why: string;
  href: string;
  tone: "bad" | "warn" | "neutral";
}

/** The admin's home: what needs a person now, then the state of the bank and the engine. */
export default function OverviewPage() {
  const overview = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/overview") });
  const proposals = useQuery({
    queryKey: ["proposals"],
    queryFn: () => api<Proposal[]>("/proposals"),
  });
  const facts = useQuery({
    queryKey: ["fact-topics"],
    queryFn: () => api<FactTopic[]>("/fact-topics"),
  });
  const pyq = useQuery({
    queryKey: ["pyq-imports"],
    queryFn: () => api<PyqImport[]>("/pyq-imports"),
  });
  const budget = useEngineBudget();
  const data = overview.data;

  const factsToCheck = facts.data?.reduce((n, t) => n + t.facts - t.verified, 0) ?? 0;
  const pyqFailed = pyq.data?.filter((i) => i.status === "FAILED").length ?? 0;
  const todos: Todo[] = data
    ? [
        {
          count: data.questions.SUSPENDED ?? 0,
          title: "Flagged questions",
          why: "Taken out of circulation after reports or odd statistics.",
          href: "/questions",
          tone: "bad" as const,
        },
        {
          count: data.drafts.NEEDS_REVIEW ?? 0,
          title: "Drafts to review",
          why: "New questions from the engine; nothing goes live without you.",
          href: "/review",
          tone: "warn" as const,
        },
        {
          count: proposals.data?.length ?? 0,
          title: "Exam date updates",
          why: "Dates read from new notices, waiting for your check.",
          href: "/proposals",
          tone: "warn" as const,
        },
        {
          count: factsToCheck,
          title: "Facts to check",
          why: "GK questions are written only from verified facts.",
          href: "/facts",
          tone: "neutral" as const,
        },
        {
          count: data.contentDrafts,
          title: "Tips to review",
          why: "This week's messages for the home screen and notifications.",
          href: "/content",
          tone: "neutral" as const,
        },
        {
          count: pyqFailed,
          title: "Past papers that failed",
          why: "The engine couldn't read them: retry or replace the link.",
          href: "/pyq",
          tone: "bad" as const,
        },
        {
          count: data.pipelineRuns24h.FAILED ?? 0,
          title: "Failed engine runs",
          why: "In the last 24 hours.",
          href: "/runs",
          tone: "bad" as const,
        },
      ].filter((todo) => todo.count > 0)
    : [];

  const published = data?.questions.PUBLISHED ?? 0;
  const suspended = data?.questions.SUSPENDED ?? 0;

  return (
    <>
      <PageHeader
        title="Overview"
        description="What needs you today, then the state of the question bank and the content engine."
      />
      <ErrorNote error={overview.error} />
      {data ? (
        <>
          <StatStrip
            items={[
              {
                label: "Published questions",
                value: published,
                hint: `${suspended} flagged`,
                tone: "good",
                Icon: FileQuestion,
              },
              {
                label: "In review",
                value: data.drafts.NEEDS_REVIEW ?? 0,
                hint: "drafts waiting",
                Icon: ClipboardCheck,
              },
              {
                label: "Open reports",
                value: data.openReports,
                hint: "from students",
                tone: data.openReports ? "warn" : undefined,
                Icon: MessageSquareWarning,
              },
              {
                label: "Active exams",
                value: data.activeExams,
                hint: `${data.activeTopics} topics`,
                Icon: GraduationCap,
              },
              {
                label: "Engine, last 24 h",
                value: `$${data.llmCostUsd24h.toFixed(2)}`,
                hint: `${data.pipelineRuns24h.SUCCEEDED ?? 0} runs ok`,
                Icon: Cpu,
              },
            ]}
          />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Section
              title="Needs you"
              description={
                todos.length
                  ? "Most urgent first. Each opens the page where you can deal with it."
                  : undefined
              }
            >
              {todos.length ? (
                <Card className="divide-y divide-border">
                  {todos.map((todo) => (
                    <Link
                      key={todo.title}
                      href={todo.href}
                      className="group flex items-center gap-4 px-4 py-3 hover:bg-surface-muted/60"
                    >
                      <span
                        className={`grid h-11 min-w-11 place-items-center rounded-xl px-2 text-lg font-bold tabular-nums ${
                          todo.tone === "bad"
                            ? "bg-wrong-surface text-wrong"
                            : todo.tone === "warn"
                              ? "bg-caution-surface text-caution"
                              : "bg-accent-soft text-on-accent-soft"
                        }`}
                      >
                        {todo.count}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 font-semibold">
                          {todo.title}
                          {todo.tone !== "neutral" ? (
                            <Badge tone={todo.tone}>
                              {todo.tone === "bad" ? "urgent" : "soon"}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="block text-sm text-text-muted">{todo.why}</span>
                      </span>
                      <ArrowRight
                        size={18}
                        className="text-text-muted transition-transform group-hover:translate-x-0.5"
                        aria-hidden
                      />
                    </Link>
                  ))}
                </Card>
              ) : (
                <Card className="flex items-center gap-3 px-4 py-6">
                  <span className="grid size-11 place-items-center rounded-xl bg-correct-surface text-correct">
                    <CheckCircle2 size={22} aria-hidden />
                  </span>
                  <div>
                    <p className="font-semibold">All caught up</p>
                    <p className="text-sm text-text-muted">
                      Nothing is waiting for you. New work arrives after each engine run.
                    </p>
                  </div>
                </Card>
              )}
            </Section>
            <div>
              <Section title="Engine spending">
                <Card className="space-y-3 p-4">
                  {budget.data ? (
                    <>
                      <Meter
                        label="Today (India time)"
                        spent={budget.data.spentTodayUsd}
                        cap={budget.data.dailyUsd}
                      />
                      <Meter
                        label="This month"
                        spent={budget.data.spentThisMonthUsd}
                        cap={budget.data.monthlyUsd}
                      />
                    </>
                  ) : (
                    <p className="text-sm text-text-muted">Loading…</p>
                  )}
                  <Link href="/runs" className="inline-flex items-center gap-1 text-sm text-accent">
                    Engine runs and limits <ArrowRight size={14} aria-hidden />
                  </Link>
                </Card>
              </Section>
              <Section title="Question bank">
                <Card className="space-y-3 p-4 text-sm">
                  <Row label="Published" value={published} />
                  <Row label="Flagged" value={suspended} />
                  <Row label="Retired" value={data.questions.RETIRED ?? 0} />
                  <Row label="Approved drafts" value={data.drafts.APPROVED ?? 0} />
                  <Row label="Auto-rejected drafts" value={data.drafts.REJECTED_AUTO ?? 0} />
                  <Link
                    href="/syllabus"
                    className="inline-flex items-center gap-1 text-sm text-accent"
                  >
                    Coverage by paper <ArrowRight size={14} aria-hidden />
                  </Link>
                </Card>
              </Section>
            </div>
          </div>
        </>
      ) : overview.isLoading ? (
        <p className="py-10 text-center text-sm text-text-muted">Loading…</p>
      ) : null}
    </>
  );
}

function Meter({ label, spent, cap }: { label: string; spent: number; cap: number }) {
  const share = cap > 0 ? spent / cap : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums">
          ${spent.toFixed(2)} <span className="text-text-muted">of ${cap.toFixed(0)}</span>
        </span>
      </div>
      <Progress
        value={spent}
        max={cap}
        showText={false}
        tone={share >= 1 ? "bad" : share >= 0.8 ? "warn" : "accent"}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between">
      <span className="text-text-muted">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}
