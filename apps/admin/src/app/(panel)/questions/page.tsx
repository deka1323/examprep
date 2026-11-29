"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { StatStrip } from "@/components/display";
import { Modal } from "@/components/modal";
import { DraftEditor } from "@/components/question-editor";
import { QuestionPreview } from "@/components/question-preview";
import { Badge, Button, Card, ErrorNote, Input, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { QuestionRow } from "@/lib/types";

type Status = "SUSPENDED" | "PUBLISHED" | "RETIRED";
const STATUS_LABEL: Record<Status, string> = {
  SUSPENDED: "Flagged",
  PUBLISHED: "Published",
  RETIRED: "Retired",
};
const REPORT_LABELS: Record<string, string> = {
  WRONG_ANSWER: "Wrong answer",
  WRONG_EXPLANATION: "Wrong explanation",
  TYPO: "Typo",
  UNCLEAR: "Unclear",
  TRANSLATION: "Translation",
  OUTDATED: "Outdated",
  OTHER: "Other",
};
const origin = (q: QuestionRow) => q.origin.replaceAll("_", " ").toLowerCase();
const topicOf = (q: QuestionRow) => q.payload.topicPaths[0] ?? "—";
const percent = (v: number | null | undefined) => (v === null || v === undefined ? null : v);

const col = columnHelper<QuestionRow>();

export default function QuestionsPage() {
  const [status, setStatus] = useState<Status>("SUSPENDED");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const questions = useQuery({
    queryKey: ["questions", status, search],
    queryFn: () =>
      api<{ items: QuestionRow[]; counts: Record<string, number> }>(
        `/questions?status=${status}&q=${encodeURIComponent(search)}`,
      ),
  });
  const rows = useMemo(() => questions.data?.items ?? [], [questions.data]);
  const counts = questions.data?.counts ?? {};
  const selected = rows.find((q) => q.id === openId) ?? null;
  const shownOfTotal = (counts[status] ?? 0) > rows.length;

  const columns = useMemo<DataTableColumn<QuestionRow>[]>(
    () => [
      col.accessor("number", {
        header: "Q#",
        meta: { alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold tabular-nums">Q#{getValue()}</span>,
      }),
      col.accessor((q) => q.payload.translations.en.stem, {
        id: "stem",
        header: "Question",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="max-w-md min-w-64">
            <p className="line-clamp-2 text-sm">{row.original.payload.translations.en.stem}</p>
            {row.original.suspendedReason ? (
              <p className="mt-0.5 line-clamp-1 text-xs text-wrong">
                {row.original.suspendedReason}
              </p>
            ) : null}
          </div>
        ),
      }),
      col.accessor(topicOf, { id: "topic", header: "Topic", meta: { filter: "select" } }),
      col.accessor((q) => q.difficulty.toLowerCase(), {
        id: "difficulty",
        header: "Level",
        meta: { filter: "select" },
      }),
      col.accessor(origin, { id: "origin", header: "Origin", meta: { filter: "select" } }),
      col.accessor((q) => q.reports.length, {
        id: "reports",
        header: "Reports",
        meta: { align: "end" },
        cell: ({ getValue }) =>
          getValue() ? (
            <Badge tone="bad">{getValue()}</Badge>
          ) : (
            <span className="text-text-muted">0</span>
          ),
      }),
      col.accessor((q) => (q.stats ? q.stats.attempts - q.stats.skipped : 0), {
        id: "answers",
        header: "Answers",
        meta: { align: "end" },
      }),
      col.accessor((q) => percent(q.stats?.pValue), {
        id: "correct",
        header: "Correct",
        meta: { align: "end" },
        sortUndefined: "last",
        cell: ({ getValue }) => {
          const v = getValue();
          return v === null ? "—" : `${Math.round(v * 100)}%`;
        },
      }),
      col.accessor((q) => percent(q.stats?.pointBiserial), {
        id: "discrimination",
        header: "Strong vs weak",
        meta: { align: "end" },
        cell: ({ getValue }) => {
          const v = getValue();
          return v === null ? (
            "—"
          ) : (
            <span className={cx(v < 0 && "font-semibold text-wrong")}>{v.toFixed(2)}</span>
          );
        },
      }),
      col.accessor((q) => (q.calibratedAt ? "Calibrated" : "Not yet"), {
        id: "calibrated",
        header: "Calibrated",
        meta: { filter: "select" },
        cell: ({ getValue }) =>
          getValue() === "Calibrated" ? (
            <Badge tone="good">calibrated</Badge>
          ) : (
            <Badge>not yet</Badge>
          ),
      }),
    ],
    [],
  );

  const tab = (s: Status, hint: string, tone?: "good" | "bad") => ({
    label: STATUS_LABEL[s],
    value: counts[s] ?? 0,
    hint,
    tone: counts[s] ? tone : undefined,
    active: status === s,
    onClick: () => {
      setStatus(s);
      setOpenId(null);
    },
  });

  return (
    <>
      <PageHeader
        title="Questions"
        description="The live question bank. Flagged questions were taken out of circulation automatically: students reported them, or their statistics suggest a wrong key. Open one to fix and republish, republish unchanged, or retire."
      />
      <StatStrip
        items={[
          tab("SUSPENDED", "out of circulation: needs you", "bad"),
          tab("PUBLISHED", "students practise these", "good"),
          tab("RETIRED", "never shown again"),
          { label: "In review", value: counts.IN_REVIEW ?? 0, hint: "drafts in the review queue" },
        ]}
      />
      <DataTable
        key={status}
        tableId="questions"
        columns={columns}
        data={rows}
        getRowId={(q) => q.id}
        onRowClick={(q) => setOpenId(q.id)}
        rowLabel={(q) => `Q#${q.number}`}
        searchPlaceholder={`Filter these ${rows.length}`}
        isLoading={questions.isLoading}
        error={questions.error}
        onRetry={() => void questions.refetch()}
        exportName={`questions-${STATUS_LABEL[status].toLowerCase()}`}
        actions={
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(String(new FormData(event.currentTarget).get("q") ?? "").trim());
            }}
          >
            <Input
              name="q"
              type="search"
              placeholder="Search the whole bank, or Q#1234"
              className="w-64"
              defaultValue={search}
              aria-label="Search the whole bank"
            />
            <Button type="submit" variant="ghost" title="Search the bank">
              <Search size={16} aria-hidden />
              <span className="sr-only">Search the bank</span>
            </Button>
          </form>
        }
        empty={{
          title: search
            ? "No questions match"
            : status === "SUSPENDED"
              ? "Nothing flagged"
              : "No questions here",
          description:
            status === "SUSPENDED" && !search
              ? "Questions appear here when students report them or the nightly statistics flag them."
              : undefined,
        }}
      />
      {shownOfTotal ? (
        <p className="mt-2 text-xs text-text-muted">
          Showing the {rows.length} most recently changed of {counts[status]}. Search the bank to
          reach the rest.
        </p>
      ) : null}
      {selected ? (
        <Modal
          size="xl"
          title={`Q#${selected.number}`}
          subtitle={topicOf(selected)}
          badges={
            <>
              <Badge
                tone={
                  selected.status === "SUSPENDED"
                    ? "bad"
                    : selected.status === "PUBLISHED"
                      ? "good"
                      : "neutral"
                }
              >
                {STATUS_LABEL[selected.status as Status]?.toLowerCase() ??
                  selected.status.toLowerCase()}
              </Badge>
              <Badge>{selected.difficulty.toLowerCase()}</Badge>
              <Badge>v{selected.version}</Badge>
              <Badge>{origin(selected)}</Badge>
              {selected.calibratedAt ? <Badge tone="good">calibrated</Badge> : null}
            </>
          }
          onClose={() => setOpenId(null)}
        >
          <QuestionDetail key={selected.id} question={selected} onDone={() => setOpenId(null)} />
        </Modal>
      ) : null}
    </>
  );
}

function QuestionDetail({ question, onDone }: { question: QuestionRow; onDone: () => void }) {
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
    onDone();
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
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <div className="min-w-0 space-y-4">
        <Card className="space-y-3 p-4">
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
      <div className="min-w-0">
        <QuestionPreview key={question.id} payload={(editing && edited) || question.payload} />
      </div>
    </div>
  );
}
