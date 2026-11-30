"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  FileDown,
  Keyboard,
  Pencil,
  Smartphone,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BulkConfirm, describeBulkResult, SelectionBar, Toast } from "@/components/bulk-review";
import { ExportDialog } from "@/components/export-pdf";
import { DraftEditor } from "@/components/question-editor";
import { QuestionPreview } from "@/components/question-preview";
import { QuestionView, type ViewLanguage } from "@/components/question-view";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Kbd, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { BulkReviewResult, CheckResult, Draft, DraftStatus } from "@/lib/types";

const CHECK_LABELS: Record<string, string> = {
  contract: "Format",
  facts: "Verified facts",
  duplicate: "Not a duplicate",
  similar: "Not a reworded copy",
  blind: "Independent solve",
  math: "Computed answer",
  key: "Official answer key",
};

const LISTS: Array<{ status: DraftStatus; label: string }> = [
  { status: "NEEDS_REVIEW", label: "To review" },
  { status: "REJECTED_AUTO", label: "Auto-rejected" },
];
const LIST_LABEL: Partial<Record<DraftStatus, string>> = {
  NEEDS_REVIEW: "To review",
  REJECTED_AUTO: "Auto-rejected",
};

type BulkAction = "approve" | "reject";
type BulkRequest = { action: BulkAction; reason?: string } & (
  { ids: string[] } | { filter: { status: DraftStatus } }
);

export default function ReviewPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DraftStatus>("NEEDS_REVIEW");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [language, setLanguage] = useState<ViewLanguage>("both");
  const [showPhone, setShowPhone] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [exporting, setExporting] = useState(false);
  // While editing, the phone preview follows the editor.
  const [edited, setEdited] = useState<QuestionDraftPayload | null>(null);
  // Bulk review: ticked drafts, the confirmation being asked, and the last result.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [confirm, setConfirm] = useState<{ action: BulkAction; all: boolean } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const queue = useQuery({
    queryKey: ["drafts", status],
    queryFn: () => api<{ items: Draft[]; total: number }>(`/drafts?status=${status}&limit=100`),
  });
  // The other list's size, for its tab (one row is enough to get its total).
  const other: DraftStatus = status === "NEEDS_REVIEW" ? "REJECTED_AUTO" : "NEEDS_REVIEW";
  const otherCount = useQuery({
    queryKey: ["drafts", other, "count"],
    queryFn: () => api<{ items: Draft[]; total: number }>(`/drafts?status=${other}&limit=1`),
  });
  const items = useMemo(() => queue.data?.items ?? [], [queue.data]);
  const totals: Partial<Record<DraftStatus, number>> = {
    [status]: queue.data?.total,
    [other]: otherCount.data?.total,
  };
  const total = queue.data?.total ?? 0;
  const sure = items.filter((d) => (d.confidence ?? 0) >= 0.8).length;
  const unsure = items.filter((d) => d.confidence !== null && d.confidence < 0.5).length;
  const pyq = items.filter((d) => d.payload.origin !== "GENERATED").length;
  const index = Math.max(
    0,
    items.findIndex((item) => item.id === selectedId),
  );
  const draft = items[index];

  const switchList = (next: DraftStatus) => {
    setStatus(next);
    setSelectedId(null);
    setChecked(new Set());
    setEditing(false);
    setRejecting(false);
  };
  const move = (step: number) =>
    setSelectedId(items[Math.min(Math.max(index + step, 0), items.length - 1)]?.id ?? null);

  const afterDecision = () => {
    setEditing(false);
    setEdited(null);
    setRejecting(false);
    // Move on to the next draft in the list (or the previous one at the end).
    setSelectedId(items[index + 1]?.id ?? items[index - 1]?.id ?? null);
    void queryClient.invalidateQueries({ queryKey: ["drafts"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };

  const approve = useMutation({
    mutationFn: (payload?: QuestionDraftPayload) =>
      api<{ questionId: string; number: number }>(`/drafts/${draft!.id}/approve`, {
        method: "POST",
        body: payload ? { payload } : {},
      }),
    onSuccess: afterDecision,
  });
  const reject = useMutation({
    mutationFn: (reason: string) =>
      api(`/drafts/${draft!.id}/reject`, { method: "POST", body: { reason } }),
    onSuccess: afterDecision,
  });

  const bulk = useMutation({
    mutationFn: (request: BulkRequest) =>
      api<BulkReviewResult>("/drafts/bulk", { method: "POST", body: request }),
    onSuccess: (result) => {
      setToast(describeBulkResult(result));
      setChecked(new Set());
      setConfirm(null);
      setEditing(false);
      setEdited(null);
      setRejecting(false);
      void queryClient.invalidateQueries({ queryKey: ["drafts"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    },
  });
  const bulkPending = bulk.isPending ? (bulk.variables?.action ?? null) : null;
  const allVisibleChecked = items.length > 0 && items.every((item) => checked.has(item.id));
  const toggle = (id: string) =>
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const runBulk = (action: BulkAction, all: boolean, reason?: string) =>
    bulk.mutate(
      all
        ? { action, reason, filter: { status } }
        : { action, reason, ids: items.filter((item) => checked.has(item.id)).map((d) => d.id) },
    );

  // Shortcuts are off while the editor, the reject field or a dialog is open. A ref (not state)
  // so the switch takes effect on the very next keystroke, before React re-renders: otherwise
  // letters typed straight after R could land as shortcuts ("a" would approve).
  const shortcutsOff = useRef(false);
  useEffect(() => {
    shortcutsOff.current = editing || rejecting || confirm !== null || exporting;
  }, [editing, rejecting, confirm, exporting]);

  const openReject = () => {
    shortcutsOff.current = true;
    setRejecting(true);
  };
  const openEditor = () => {
    shortcutsOff.current = true;
    setEditing(true);
  };

  // Keyboard-first review: J/K move, A approves, E edits, R rejects, X ticks. Ignored while typing.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || !draft) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (shortcutsOff.current) {
        if (event.key === "Escape") {
          setRejecting(false);
          setEditing(false);
          setEdited(null);
        }
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "j" || key === "arrowdown")
        setSelectedId(items[Math.min(index + 1, items.length - 1)]?.id ?? null);
      else if (key === "k" || key === "arrowup")
        setSelectedId(items[Math.max(index - 1, 0)]?.id ?? null);
      else if (key === "a" && !approve.isPending) approve.mutate(undefined);
      else if (key === "e") openEditor();
      else if (key === "r") openReject();
      else if (key === "x") toggle(draft.id);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, items, index, approve]);

  const phoneVisible = showPhone || editing;

  return (
    <>
      {/* Header: title, the two lists as tabs, and the page's tools. */}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold tracking-tight">Review queue</h1>
          <p className="text-sm text-text-muted">
            Read each question, then approve it to publish or reject it. Nothing reaches students
            until you approve it.
          </p>
        </div>
        <Button variant="ghost" onClick={() => setShowKeys((v) => !v)} aria-expanded={showKeys}>
          <Keyboard size={16} aria-hidden /> Shortcuts
        </Button>
        <Button onClick={() => setExporting(true)} disabled={!total && !checked.size}>
          <FileDown size={16} aria-hidden /> Export PDF
        </Button>
      </div>
      {showKeys ? (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-muted px-3 py-2 text-xs text-text-muted">
          <span>
            <Kbd>J</Kbd> / <Kbd>K</Kbd> next / previous
          </span>
          <span>
            <Kbd>A</Kbd> approve
          </span>
          <span>
            <Kbd>E</Kbd> edit
          </span>
          <span>
            <Kbd>R</Kbd> reject
          </span>
          <span>
            <Kbd>X</Kbd> tick for bulk actions
          </span>
          <span>
            <Kbd>Esc</Kbd> cancel
          </span>
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="tablist" aria-label="Lists" className="flex rounded-lg bg-surface-muted p-0.5">
          {LISTS.map((list) => (
            <button
              key={list.status}
              type="button"
              role="tab"
              aria-selected={status === list.status}
              onClick={() => switchList(list.status)}
              className={cx(
                "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-semibold",
                status === list.status ? "bg-surface shadow-sm" : "text-text-muted hover:text-text",
              )}
            >
              {list.label}
              <span
                className={cx(
                  "rounded-full px-1.5 text-xs tabular-nums",
                  list.status === "NEEDS_REVIEW" && totals[list.status]
                    ? "bg-caution-surface text-caution"
                    : "bg-surface-muted text-text-muted",
                )}
              >
                {totals[list.status]?.toLocaleString() ?? "…"}
              </span>
            </button>
          ))}
        </div>
        {items.length ? (
          <p
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted"
            title={`Counted over the ${items.length} drafts loaded`}
          >
            <Dot className="bg-correct" /> {sure} confident
            <Dot className="bg-wrong" /> {unsure} unsure
            <Dot className="bg-accent" /> {pyq} from past papers
            <span className="opacity-70">· in the {items.length} shown</span>
          </p>
        ) : null}
      </div>

      <ErrorNote error={queue.error} />
      {queue.isSuccess && items.length === 0 ? (
        <EmptyState title={status === "NEEDS_REVIEW" ? "All caught up" : "Nothing auto-rejected"}>
          {status === "NEEDS_REVIEW"
            ? "New drafts appear here after each engine run. Set generation targets to tell the engine what to write."
            : "Drafts that fail a check land here, with the reason, so you can see what the engine gets wrong."}
        </EmptyState>
      ) : null}

      {draft ? (
        <div
          className={cx(
            "grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]",
            phoneVisible && "2xl:grid-cols-[300px_minmax(0,1fr)_380px]",
          )}
        >
          {/* The list: tick drafts for bulk actions, click one to read it. */}
          <Card className="max-h-[80dvh] self-start overflow-y-auto p-1.5 lg:sticky lg:top-6">
            <div className="sticky top-0 z-10 -mx-1.5 -mt-1.5 mb-1 flex items-center gap-2 border-b border-border bg-surface px-3 py-2 text-xs">
              <SelectAll
                checked={allVisibleChecked}
                partial={!allVisibleChecked && items.some((item) => checked.has(item.id))}
                disabled={bulk.isPending}
                onChange={(on) =>
                  setChecked(on ? new Set(items.map((item) => item.id)) : new Set())
                }
              />
              <span className="flex-1 text-text-muted tabular-nums">
                {checked.size
                  ? `${checked.size} ticked`
                  : total > items.length
                    ? `${items.length} of ${total.toLocaleString()}`
                    : `${items.length} drafts`}
              </span>
              <button
                type="button"
                className="font-semibold text-correct hover:underline disabled:opacity-50"
                disabled={bulk.isPending}
                onClick={() => setConfirm({ action: "approve", all: true })}
              >
                Approve all
              </button>
              <span className="text-text-muted">·</span>
              <button
                type="button"
                className="font-semibold text-wrong hover:underline disabled:opacity-50"
                disabled={bulk.isPending}
                onClick={() => setConfirm({ action: "reject", all: true })}
              >
                Reject all
              </button>
            </div>
            <ul>
              {items.map((item, itemIndex) => (
                <li
                  key={item.id}
                  className={cx(
                    "flex items-start rounded-lg",
                    itemIndex === index
                      ? "bg-accent-soft/60 ring-1 ring-accent/30"
                      : "hover:bg-surface-muted/60",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-3 ml-3 shrink-0"
                    aria-label={`Tick question ${itemIndex + 1}`}
                    checked={checked.has(item.id)}
                    disabled={bulk.isPending}
                    onChange={() => toggle(item.id)}
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    aria-current={itemIndex === index ? "true" : undefined}
                    className="min-w-0 flex-1 px-2.5 py-2 text-left"
                  >
                    <span className="mb-0.5 flex items-center gap-2 text-xs text-text-muted">
                      <span className="font-semibold tabular-nums">{itemIndex + 1}.</span>
                      <ConfidenceBadge value={item.confidence} />
                      <span className="truncate">{topicName(item.payload.topicPaths[0])}</span>
                    </span>
                    <span className="line-clamp-2 text-sm leading-snug">
                      {item.payload.translations.en.stem}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          {/* The question being reviewed. */}
          <div className="min-w-0 space-y-4">
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
                <span className="text-sm font-semibold tabular-nums">
                  Question {index + 1}
                  <span className="font-normal text-text-muted"> of {total.toLocaleString()}</span>
                </span>
                <div className="flex">
                  <Button
                    variant="ghost"
                    className="h-8 px-2"
                    onClick={() => move(-1)}
                    disabled={index === 0}
                    aria-label="Previous question"
                  >
                    <ChevronLeft size={18} aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 px-2"
                    onClick={() => move(1)}
                    disabled={index >= items.length - 1}
                    aria-label="Next question"
                  >
                    <ChevronRight size={18} aria-hidden />
                  </Button>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {!editing ? (
                    <LanguageSwitch
                      value={language}
                      onChange={setLanguage}
                      hasAssamese={Boolean(draft.payload.translations.as)}
                    />
                  ) : null}
                  <Button
                    variant="ghost"
                    className={cx("h-8 px-2.5 text-xs", showPhone && "bg-surface-muted text-text")}
                    onClick={() => setShowPhone((v) => !v)}
                    aria-pressed={showPhone}
                  >
                    <Smartphone size={15} aria-hidden /> Phone preview
                  </Button>
                </div>
              </div>

              <div className="px-5 py-5 sm:px-7">
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <ConfidenceBadge value={draft.confidence} long />
                  <Badge>{draft.payload.difficulty.toLowerCase()}</Badge>
                  {draft.payload.topicPaths.map((path) => (
                    <Badge key={path}>{path.replaceAll("/", " › ")}</Badge>
                  ))}
                  {draft.payload.pyq ? (
                    <Badge tone="accent">PYQ {draft.payload.pyq.year}</Badge>
                  ) : null}
                  {draft.payload.isCurrentAffairs ? (
                    <Badge tone="warn">current affairs</Badge>
                  ) : null}
                </div>

                {draft.rejectReason ? (
                  <p className="mb-4 flex items-start gap-2 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
                    <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
                    <span>
                      <span className="font-semibold">Flagged: </span>
                      {draft.rejectReason}
                    </span>
                  </p>
                ) : null}

                {editing ? (
                  <DraftEditor
                    key={draft.id}
                    payload={draft.payload}
                    pending={approve.isPending}
                    onCancel={() => {
                      setEditing(false);
                      setEdited(null);
                    }}
                    onChange={setEdited}
                    onApprove={(payload) => approve.mutate(payload)}
                  />
                ) : (
                  <QuestionView payload={draft.payload} language={language} />
                )}
              </div>

              {!editing ? (
                <div className="space-y-3 border-t border-border bg-surface-muted/40 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      className="px-5"
                      onClick={() => approve.mutate(undefined)}
                      disabled={approve.isPending}
                    >
                      <ThumbsUp size={16} aria-hidden /> Approve & publish
                    </Button>
                    <Button onClick={openEditor}>
                      <Pencil size={16} aria-hidden /> Edit first
                    </Button>
                    <Button variant="danger" onClick={openReject}>
                      <ThumbsDown size={16} aria-hidden /> Reject
                    </Button>
                    <label className="ml-auto flex items-center gap-2 text-sm text-text-muted">
                      <input
                        type="checkbox"
                        checked={checked.has(draft.id)}
                        disabled={bulk.isPending}
                        onChange={() => toggle(draft.id)}
                      />
                      Tick for bulk
                    </label>
                  </div>
                  {rejecting ? (
                    <form
                      className="flex gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const reason = String(
                          new FormData(event.currentTarget).get("reason") ?? "",
                        );
                        reject.mutate(reason);
                      }}
                    >
                      <Input
                        name="reason"
                        autoFocus
                        placeholder="Why? (wrong key, unclear, off-syllabus…)"
                        required
                        minLength={3}
                        onKeyDown={(event) => event.key === "Escape" && setRejecting(false)}
                      />
                      <Button type="submit" variant="danger" disabled={reject.isPending}>
                        Reject
                      </Button>
                      <Button variant="ghost" onClick={() => setRejecting(false)}>
                        Cancel
                      </Button>
                    </form>
                  ) : null}
                  <ErrorNote error={approve.error ?? reject.error} />
                </div>
              ) : null}
            </Card>

            <ChecksCard checks={draft.checks} run={draft.run} createdAt={draft.createdAt} />
          </div>

          {phoneVisible ? (
            <div className="lg:col-span-2 2xl:col-span-1">
              <p className="mb-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
                On a student’s phone
              </p>
              <QuestionPreview key={draft.id} payload={(editing && edited) || draft.payload} />
            </div>
          ) : null}
        </div>
      ) : null}

      {checked.size > 0 && !confirm && !exporting ? (
        <SelectionBar
          count={checked.size}
          pending={bulkPending}
          onApprove={() => runBulk("approve", false)}
          onReject={() => setConfirm({ action: "reject", all: false })}
          onClear={() => setChecked(new Set())}
        />
      ) : null}
      {!confirm && bulk.error ? (
        <div className="fixed inset-x-0 bottom-20 z-40 mx-auto w-fit max-w-md">
          <ErrorNote error={bulk.error} />
        </div>
      ) : null}
      {confirm ? (
        <BulkConfirm
          action={confirm.action}
          count={confirm.all ? total : checked.size}
          subtitle={
            confirm.all
              ? `Every draft in ${LIST_LABEL[status] ?? status}` +
                (total > items.length ? `, not just the ${items.length} on screen.` : ".")
              : undefined
          }
          pending={bulk.isPending}
          error={bulk.error}
          onConfirm={(reason) => runBulk(confirm.action, confirm.all, reason)}
          onClose={() => {
            bulk.reset();
            setConfirm(null);
          }}
        />
      ) : null}
      {exporting ? (
        <ExportDialog
          status={status}
          listLabel={LIST_LABEL[status] ?? status}
          total={total}
          ticked={items.filter((item) => checked.has(item.id)).map((item) => item.id)}
          onClose={() => setExporting(false)}
        />
      ) : null}
      {toast ? <Toast message={toast} onDone={clearToast} /> : null}
    </>
  );
}

const topicName = (path: string | undefined) => path?.split("/").at(-1)?.replaceAll("-", " ");

function Dot({ className }: { className: string }) {
  return <span className={cx("inline-block size-2 rounded-full", className)} aria-hidden />;
}

function LanguageSwitch({
  value,
  onChange,
  hasAssamese,
}: {
  value: ViewLanguage;
  onChange: (value: ViewLanguage) => void;
  hasAssamese: boolean;
}) {
  const options: Array<{ value: ViewLanguage; label: string }> = [
    { value: "en", label: "English" },
    { value: "as", label: "অসমীয়া" },
    { value: "both", label: "Both" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Language"
      className="flex rounded-lg bg-surface-muted p-0.5 text-xs"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={option.value !== "en" && !hasAssamese}
          onClick={() => onChange(option.value)}
          className={cx(
            "rounded-md px-2.5 py-1 font-medium disabled:opacity-40",
            value === option.value ? "bg-surface shadow-sm" : "text-text-muted",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Ticks every draft on screen; shows a dash when only some are ticked. */
function SelectAll({
  checked,
  partial,
  disabled,
  onChange,
}: {
  checked: boolean;
  partial: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label="Tick all drafts on screen"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

function ConfidenceBadge({ value, long }: { value: number | null; long?: boolean }) {
  if (value === null) return <Badge>—</Badge>;
  const percent = Math.round(value * 100);
  return (
    <Badge tone={value >= 0.8 ? "good" : value >= 0.5 ? "warn" : "bad"}>
      {percent}%{long ? " confident" : ""}
    </Badge>
  );
}

/** What the content engine checked, failures first; passed checks fold into one line. */
function ChecksCard({
  checks,
  run,
  createdAt,
}: {
  checks: Record<string, CheckResult> | null;
  run: Draft["run"];
  createdAt: string;
}) {
  const entries = Object.entries(checks ?? {});
  const failed = entries.filter(([, check]) => check.passed === false);
  const passed = entries.filter(([, check]) => check.passed === true);
  const skipped = entries.filter(([, check]) => check.passed === null);
  return (
    <Card className="px-5 py-4">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">Automatic checks</h2>
        <span className="text-xs text-text-muted">
          {passed.length} passed
          {failed.length ? ` · ${failed.length} failed` : ""}
          {skipped.length ? ` · ${skipped.length} not applicable` : ""}
        </span>
        {run ? (
          <span className="ml-auto text-xs text-text-muted">
            {run.flow} · {new Date(createdAt).toLocaleString()}
          </span>
        ) : null}
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-text-muted">No checks recorded.</p>
      ) : (
        <ul className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
          {[...failed, ...passed, ...skipped].map(([name, check]) => (
            <li key={name} className="flex items-start gap-2 text-sm">
              {check.passed === null ? (
                <CircleDashed
                  size={16}
                  className="mt-0.5 shrink-0 text-text-muted"
                  aria-label="not applicable"
                />
              ) : check.passed ? (
                <CheckCircle2
                  size={16}
                  className="mt-0.5 shrink-0 text-correct"
                  aria-label="passed"
                />
              ) : (
                <XCircle size={16} className="mt-0.5 shrink-0 text-wrong" aria-label="failed" />
              )}
              <span>
                <span className={cx("font-medium", check.passed === false && "text-wrong")}>
                  {CHECK_LABELS[name] ?? name}
                </span>
                {check.detail ? (
                  <span className="block text-xs text-text-muted">{check.detail}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
