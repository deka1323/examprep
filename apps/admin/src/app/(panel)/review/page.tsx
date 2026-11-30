"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, Pencil, ThumbsDown, ThumbsUp, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { BulkConfirm, describeBulkResult, SelectionBar, Toast } from "@/components/bulk-review";
import { StatStrip } from "@/components/display";
import { DraftEditor } from "@/components/question-editor";
import { QuestionPreview } from "@/components/question-preview";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Kbd,
  PageHeader,
  cx,
} from "@/components/ui";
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

const STATUS_LABELS: Partial<Record<DraftStatus, string>> = {
  NEEDS_REVIEW: "Needs review",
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
  // The other list's size, for the briefing (one row is enough to get its total).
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
  const sure = items.filter((d) => (d.confidence ?? 0) >= 0.8).length;
  const unsure = items.filter((d) => d.confidence !== null && d.confidence < 0.5).length;
  const pyq = items.filter((d) => d.payload.origin !== "GENERATED").length;
  const index = Math.max(
    0,
    items.findIndex((item) => item.id === selectedId),
  );
  const draft = items[index];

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
  const total = queue.data?.total ?? 0;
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

  // Shortcuts are off while the editor or the reject field is open. A ref (not state) so the
  // switch takes effect on the very next keystroke, before React re-renders: otherwise letters
  // typed straight after R could land as shortcuts ("a" would approve).
  const shortcutsOff = useRef(false);
  useEffect(() => {
    shortcutsOff.current = editing || rejecting || confirm !== null;
  }, [editing, rejecting, confirm]);

  const openReject = () => {
    shortcutsOff.current = true;
    setRejecting(true);
  };
  const openEditor = () => {
    shortcutsOff.current = true;
    setEditing(true);
  };

  // Keyboard-first review: J/K move, A approves, E edits, R rejects. Ignored while typing.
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
      if (key === "j") setSelectedId(items[Math.min(index + 1, items.length - 1)]?.id ?? null);
      else if (key === "k") setSelectedId(items[Math.max(index - 1, 0)]?.id ?? null);
      else if (key === "a" && !approve.isPending) approve.mutate(undefined);
      else if (key === "e") openEditor();
      else if (key === "x") toggle(draft.id);
      else if (key === "r") openReject();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft, items, index, approve]);

  return (
    <>
      <PageHeader
        title="Review queue"
        description="Drafts from the content engine, highest confidence first. Nothing reaches students until you approve it."
        actions={
          <span className="hidden items-center gap-1.5 text-xs text-text-muted lg:flex">
            <Kbd>J</Kbd>/<Kbd>K</Kbd> move · <Kbd>A</Kbd> approve · <Kbd>E</Kbd> edit · <Kbd>R</Kbd>{" "}
            reject · <Kbd>X</Kbd> select
          </span>
        }
      />

      <StatStrip
        items={[
          {
            label: "Needs review",
            value: totals.NEEDS_REVIEW ?? "…",
            hint: "nothing goes live without you",
            tone: totals.NEEDS_REVIEW ? "warn" : "good",
            active: status === "NEEDS_REVIEW",
            onClick: () => {
              setStatus("NEEDS_REVIEW");
              setSelectedId(null);
              setChecked(new Set());
            },
          },
          {
            label: "Auto-rejected",
            value: totals.REJECTED_AUTO ?? "…",
            hint: "failed a check: see why",
            active: status === "REJECTED_AUTO",
            onClick: () => {
              setStatus("REJECTED_AUTO");
              setSelectedId(null);
              setChecked(new Set());
            },
          },
          {
            label: "Confident",
            value: sure,
            hint: "80% or more, in this list",
            tone: sure ? "good" : undefined,
          },
          {
            label: "Unsure",
            value: unsure,
            hint: "under 50%: read closely",
            tone: unsure ? "bad" : undefined,
          },
          { label: "From past papers", value: pyq, hint: "marked PYQ with the year" },
        ]}
      />
      {draft ? (
        <p className="mb-3 text-sm text-text-muted tabular-nums">
          Draft {index + 1} of {items.length}
          {queue.data && queue.data.total > items.length
            ? ` (the first ${items.length} of ${queue.data.total})`
            : ""}
        </p>
      ) : null}

      <ErrorNote error={queue.error} />
      {queue.isSuccess && items.length === 0 ? (
        <EmptyState title={status === "NEEDS_REVIEW" ? "All caught up" : "Nothing auto-rejected"}>
          {status === "NEEDS_REVIEW"
            ? "New drafts appear here after each engine run. Set generation targets to tell the engine what to write."
            : "Drafts that fail a check land here, with the reason, so you can see what the engine gets wrong."}
        </EmptyState>
      ) : null}

      {draft ? (
        <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_minmax(0,380px)]">
          <Card className="max-h-[75dvh] overflow-y-auto p-1.5 xl:sticky xl:top-6 xl:self-start">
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
                {checked.size ? `${checked.size} of ${items.length}` : `${items.length} shown`}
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
                    itemIndex === index ? "bg-surface-muted" : "hover:bg-surface-muted/60",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-3 ml-3 shrink-0"
                    aria-label={`Select: ${item.payload.translations.en.stem.slice(0, 60)}`}
                    checked={checked.has(item.id)}
                    disabled={bulk.isPending}
                    onChange={() => toggle(item.id)}
                  />
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className="min-w-0 flex-1 px-2.5 py-2.5 text-left"
                  >
                    <span className="mb-1 flex items-center gap-2">
                      <ConfidenceBadge value={item.confidence} />
                      <span className="text-xs text-text-muted">{item.payload.topicPaths[0]}</span>
                    </span>
                    <span className="line-clamp-2 text-sm">
                      {item.payload.translations.en.stem}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <div className="min-w-0 space-y-4">
            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <ConfidenceBadge value={draft.confidence} />
                <Badge>{draft.payload.difficulty}</Badge>
                <Badge>{draft.payload.topicPaths.join(", ")}</Badge>
                {draft.run ? (
                  <span className="text-xs text-text-muted">
                    {draft.run.flow} · {new Date(draft.createdAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
              {draft.rejectReason ? (
                <p className="mb-3 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
                  {draft.rejectReason}
                </p>
              ) : null}
              <ChecksList checks={draft.checks} />
            </Card>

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
              <Card className="space-y-3 p-4">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    onClick={() => approve.mutate(undefined)}
                    disabled={approve.isPending}
                  >
                    <ThumbsUp size={16} aria-hidden /> Approve <Kbd>A</Kbd>
                  </Button>
                  <Button onClick={openEditor}>
                    <Pencil size={16} aria-hidden /> Edit <Kbd>E</Kbd>
                  </Button>
                  <Button variant="danger" onClick={openReject}>
                    <ThumbsDown size={16} aria-hidden /> Reject <Kbd>R</Kbd>
                  </Button>
                </div>
                {rejecting ? (
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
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
                  </form>
                ) : null}
                <ErrorNote error={approve.error ?? reject.error} />
              </Card>
            )}
          </div>

          <div className="lg:col-span-2 xl:col-span-1">
            <QuestionPreview key={draft.id} payload={(editing && edited) || draft.payload} />
          </div>
        </div>
      ) : null}

      {checked.size > 0 && !confirm ? (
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
              ? `Every draft in ${STATUS_LABELS[status] ?? status}` +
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
      {toast ? <Toast message={toast} onDone={clearToast} /> : null}
    </>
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
      aria-label="Select all drafts on screen"
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

function ConfidenceBadge({ value }: { value: number | null }) {
  if (value === null) return <Badge>—</Badge>;
  const percent = Math.round(value * 100);
  return <Badge tone={value >= 0.8 ? "good" : value >= 0.5 ? "warn" : "bad"}>{percent}%</Badge>;
}

function ChecksList({ checks }: { checks: Record<string, CheckResult> | null }) {
  if (!checks) return null;
  return (
    <ul className="grid gap-1.5 sm:grid-cols-2">
      {Object.entries(checks).map(([name, check]) => (
        <li key={name} className="flex items-start gap-2 text-sm">
          {check.passed === null ? (
            <CircleDashed
              size={16}
              className="mt-0.5 shrink-0 text-text-muted"
              aria-label="not applicable"
            />
          ) : check.passed ? (
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-correct" aria-label="passed" />
          ) : (
            <XCircle size={16} className="mt-0.5 shrink-0 text-wrong" aria-label="failed" />
          )}
          <span>
            <span className="font-medium">{CHECK_LABELS[name] ?? name}</span>
            {check.detail ? (
              <span className="block text-xs text-text-muted">{check.detail}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
