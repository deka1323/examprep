"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useCallback, useState } from "react";

import { DraftEditor } from "@/components/question-editor";
import { QuestionPreview } from "@/components/question-preview";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { QuestionRow } from "@/lib/types";

type Status = "SUSPENDED" | "PUBLISHED" | "RETIRED";
const TABS: Array<{ status: Status; label: string }> = [
  { status: "SUSPENDED", label: "Flagged" },
  { status: "PUBLISHED", label: "Published" },
  { status: "RETIRED", label: "Retired" },
];
const REPORT_LABELS: Record<string, string> = {
  WRONG_ANSWER: "Wrong answer",
  WRONG_EXPLANATION: "Wrong explanation",
  TYPO: "Typo",
  UNCLEAR: "Unclear",
  TRANSLATION: "Translation",
  OUTDATED: "Outdated",
  OTHER: "Other",
};

export default function QuestionsPage() {
  const [status, setStatus] = useState<Status>("SUSPENDED");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const questions = useQuery({
    queryKey: ["questions", status, search],
    queryFn: () =>
      api<{ items: QuestionRow[]; counts: Record<string, number> }>(
        `/questions?status=${status}&q=${encodeURIComponent(search)}`,
      ),
  });
  const items = questions.data?.items ?? [];
  const current = items.find((item) => item.id === selected) ?? items[0];

  return (
    <>
      <PageHeader
        title="Questions"
        description="Flagged questions were taken out of circulation automatically: students reported them, or their statistics suggest a wrong key. Fix and republish, republish unchanged, or retire."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 border-b border-border">
        <div className="flex gap-1" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.status}
              type="button"
              role="tab"
              aria-selected={status === tab.status}
              onClick={() => {
                setStatus(tab.status);
                setSelected(null);
              }}
              className={cx(
                "-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
                status === tab.status
                  ? "border-accent"
                  : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {tab.label}
              <span className="ml-1.5 text-text-muted">
                {questions.data?.counts[tab.status] ?? 0}
              </span>
            </button>
          ))}
        </div>
        <form
          className="mb-2 ml-auto flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(String(new FormData(event.currentTarget).get("q") ?? ""));
            setSelected(null);
          }}
        >
          <Input
            name="q"
            placeholder="Search text or Q#1234"
            className="w-64"
            defaultValue={search}
          />
          <Button type="submit" variant="ghost" title="Search">
            <Search size={16} aria-hidden />
            <span className="sr-only">Search</span>
          </Button>
        </form>
      </div>
      <ErrorNote error={questions.error} />
      {questions.isSuccess && items.length === 0 ? (
        <EmptyState title={status === "SUSPENDED" ? "Nothing flagged" : "No questions found"}>
          {status === "SUSPENDED"
            ? "Questions appear here when students report them or the nightly statistics flag them."
            : null}
        </EmptyState>
      ) : null}
      {current ? (
        <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)_minmax(0,380px)]">
          <Card className="max-h-[75dvh] overflow-y-auto p-1.5 xl:sticky xl:top-6 xl:self-start">
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(item.id)}
                    className={cx(
                      "w-full rounded-lg px-3 py-2.5 text-left",
                      item.id === current.id ? "bg-surface-muted" : "hover:bg-surface-muted/60",
                    )}
                  >
                    <span className="mb-1 flex items-center gap-2 text-xs text-text-muted">
                      <span className="font-semibold text-text">Q#{item.number}</span>
                      {item.payload.topicPaths[0]}
                      {item.reports.length ? (
                        <Badge tone="bad">{item.reports.length} reports</Badge>
                      ) : null}
                    </span>
                    <span className="line-clamp-2 text-sm">
                      {item.payload.translations.en.stem}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <QuestionDetail key={current.id} question={current} />
        </div>
      ) : null}
    </>
  );
}

function QuestionDetail({ question }: { question: QuestionRow }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [edited, setEdited] = useState<QuestionDraftPayload | null>(null);
  const onChange = useCallback((payload: QuestionDraftPayload) => setEdited(payload), []);
  const done = () => {
    setEditing(false);
    setEdited(null);
    void queryClient.invalidateQueries({ queryKey: ["questions"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };
  const republish = useMutation({
    mutationFn: (payload?: QuestionDraftPayload) =>
      api(`/questions/${question.id}/republish`, {
        method: "POST",
        body: payload ? { payload } : {},
      }),
    onSuccess: done,
  });
  const retire = useMutation({
    mutationFn: (reason: string) =>
      api(`/questions/${question.id}/retire`, { method: "POST", body: { reason } }),
    onSuccess: done,
  });
  const stats = question.stats;
  const answered = stats ? stats.attempts - stats.skipped : 0;

  return (
    <>
      <div className="min-w-0 space-y-4">
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Q#{question.number}</span>
            <Badge>{question.difficulty}</Badge>
            <Badge>v{question.version}</Badge>
            <Badge>{question.origin.replaceAll("_", " ").toLowerCase()}</Badge>
            {question.calibratedAt ? <Badge tone="good">calibrated</Badge> : null}
          </div>
          {question.suspendedReason ? (
            <p className="rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
              {question.suspendedReason}
            </p>
          ) : null}
          {stats && stats.attempts > 0 ? (
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-text-muted">Answers</dt>
                <dd className="font-semibold tabular-nums">{answered}</dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Correct</dt>
                <dd className="font-semibold tabular-nums">
                  {stats.pValue === null ? "—" : `${Math.round(stats.pValue * 100)}%`}
                </dd>
              </div>
              <div>
                <dt
                  className="text-xs text-text-muted"
                  title="Correlation between getting this right and overall ability; negative suggests a wrong key"
                >
                  Strong vs weak
                </dt>
                <dd
                  className={cx(
                    "font-semibold tabular-nums",
                    (stats.pointBiserial ?? 0) < 0 && "text-wrong",
                  )}
                >
                  {stats.pointBiserial === null ? "—" : stats.pointBiserial.toFixed(2)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-text-muted">Avg time</dt>
                <dd className="font-semibold tabular-nums">
                  {stats.avgTimeMs ? `${Math.round(stats.avgTimeMs / 1000)} s` : "—"}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-text-muted">No answers yet.</p>
          )}
          {stats?.optionPicks?.length ? (
            <div className="space-y-1">
              {stats.optionPicks.map((count, index) => {
                const share = answered ? count / answered : 0;
                const isKey = index === question.payload.correctOption;
                return (
                  <div key={index} className="flex items-center gap-2 text-xs">
                    <span className={cx("w-5 font-semibold", isKey && "text-correct")}>
                      {String.fromCharCode(65 + index)}
                    </span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                      <span
                        className={cx("block h-full", isKey ? "bg-correct" : "bg-text-muted/50")}
                        style={{ width: `${share * 100}%` }}
                      />
                    </span>
                    <span className="w-24 truncate text-text-muted">
                      {question.payload.translations.en.options[index]}
                    </span>
                    <span className="w-10 text-right tabular-nums">{Math.round(share * 100)}%</span>
                  </div>
                );
              })}
            </div>
          ) : null}
          {question.reports.length ? (
            <ul className="space-y-1 text-sm">
              {question.reports.map((report) => (
                <li key={report.id} className="flex gap-2">
                  <Badge tone="bad">{REPORT_LABELS[report.reason] ?? report.reason}</Badge>
                  <span className="text-text-muted">
                    {report.note ?? "no comment"} · {report.language}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>

        {editing ? (
          <DraftEditor
            payload={question.payload}
            pending={republish.isPending}
            onCancel={() => {
              setEditing(false);
              setEdited(null);
            }}
            onChange={onChange}
            onApprove={(payload) => republish.mutate(payload)}
            submitLabel="Save & republish"
          />
        ) : question.status !== "RETIRED" ? (
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => setEditing(true)}>
                Fix &amp; republish
              </Button>
              {question.status === "SUSPENDED" ? (
                <Button onClick={() => republish.mutate(undefined)} disabled={republish.isPending}>
                  Republish unchanged
                </Button>
              ) : null}
              <Button variant="danger" onClick={() => setRetiring(true)}>
                Retire
              </Button>
            </div>
            {retiring ? (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  retire.mutate(String(new FormData(event.currentTarget).get("reason") ?? ""));
                }}
              >
                <Input
                  name="reason"
                  autoFocus
                  required
                  minLength={3}
                  placeholder="Why? (wrong beyond repair, outdated, off-syllabus…)"
                />
                <Button type="submit" variant="danger" disabled={retire.isPending}>
                  Retire
                </Button>
              </form>
            ) : null}
          </Card>
        ) : null}
        <ErrorNote error={republish.error ?? retire.error} />
      </div>
      <div className="lg:col-span-2 xl:col-span-1">
        <QuestionPreview key={question.id} payload={(editing && edited) || question.payload} />
      </div>
    </>
  );
}
