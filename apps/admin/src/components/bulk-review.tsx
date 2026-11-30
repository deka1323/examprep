"use client";

import { Loader2, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { useEffect, useState } from "react";

import { Modal } from "./modal";
import { Button, ErrorNote, Input } from "./ui";
import type { BulkReviewResult } from "@/lib/types";

const SKIP_LABELS: Record<string, string> = {
  NOT_REVIEWABLE: "no longer pending",
  NOT_FOUND: "not found",
  INVALID_PAYLOAD: "invalid format",
  UNKNOWN_TOPIC: "unknown topic",
  DUPLICATE: "duplicate",
};

/** "Approved 12 · skipped 2 (1 duplicate, 1 unknown topic)". */
export function describeBulkResult(result: BulkReviewResult): string {
  const done = result.approved
    ? `Approved ${result.approved.toLocaleString()}`
    : `Rejected ${result.rejected.toLocaleString()}`;
  if (!result.skipped) return done;
  const reasons = Object.entries(result.skippedBy)
    .map(([code, count]) => `${count} ${SKIP_LABELS[code] ?? code}`)
    .join(", ");
  return `${done} · skipped ${result.skipped.toLocaleString()} (${reasons})`;
}

export function Spinner() {
  return <Loader2 size={16} className="animate-spin" aria-hidden />;
}

/** The compact bar pinned to the bottom of the screen while drafts are selected. */
export function SelectionBar({
  count,
  pending,
  onApprove,
  onReject,
  onClear,
}: {
  count: number;
  /** The running action, if any: its button shows progress and every button is disabled. */
  pending: "approve" | "reject" | null;
  onApprove: () => void;
  onReject: () => void;
  onClear: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Selected drafts"
      className="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit items-center gap-1 rounded-full border border-border bg-surface py-1 pr-1 pl-4 text-sm shadow-lg"
    >
      <span className="pr-2 font-semibold tabular-nums">{count} selected</span>
      <Button
        variant="ghost"
        className="h-8 rounded-full text-correct"
        disabled={pending !== null}
        onClick={onApprove}
      >
        {pending === "approve" ? <Spinner /> : <ThumbsUp size={15} aria-hidden />} Approve
      </Button>
      <Button
        variant="ghost"
        className="h-8 rounded-full text-wrong"
        disabled={pending !== null}
        onClick={onReject}
      >
        {pending === "reject" ? <Spinner /> : <ThumbsDown size={15} aria-hidden />} Reject
      </Button>
      <Button
        variant="ghost"
        className="h-8 rounded-full"
        disabled={pending !== null}
        onClick={onClear}
        aria-label="Clear selection"
      >
        <X size={15} aria-hidden /> Clear
      </Button>
    </div>
  );
}

/**
 * Asks before a bulk action, showing how many drafts it covers. Reject takes an optional reason
 * shared by every draft.
 */
export function BulkConfirm({
  action,
  count,
  subtitle,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  action: "approve" | "reject";
  count: number;
  subtitle?: string;
  pending: boolean;
  error: unknown;
  onConfirm: (reason?: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const noun = `${count.toLocaleString()} draft${count === 1 ? "" : "s"}`;
  const verb = action === "approve" ? "Approve" : "Reject";
  return (
    <Modal
      size="md"
      title={`${verb} ${noun}?`}
      subtitle={subtitle}
      onClose={() => !pending && onClose()}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={action === "approve" ? "primary" : "danger"}
            disabled={pending}
            onClick={() => onConfirm(reason.trim() || undefined)}
          >
            {pending ? <Spinner /> : null}
            {pending ? `${verb === "Approve" ? "Approving" : "Rejecting"}…` : `${verb} ${noun}`}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) onConfirm(reason.trim() || undefined);
        }}
      >
        {action === "approve" ? (
          <p>
            Each draft is checked as if approved on its own and goes live for students. Drafts that
            fail a check (format, topic, duplicate) are skipped and stay in the list.
          </p>
        ) : (
          <>
            <p>The drafts are marked rejected and never reach students.</p>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-text-muted">
                Reason, shown on every draft (optional)
              </span>
              <Input
                autoFocus
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Rejected in bulk review"
                disabled={pending}
              />
            </label>
          </>
        )}
        {pending ? (
          <p className="text-text-muted" role="status">
            Working through {noun}. This can take a minute for a long list.
          </p>
        ) : null}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

/** A short-lived message in the corner: the result of an action. */
export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 6000);
    return () => clearTimeout(timer);
  }, [message, onDone]);
  return (
    <div
      role="status"
      className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm shadow-lg"
    >
      <span className="flex-1">{message}</span>
      <button
        type="button"
        onClick={onDone}
        aria-label="Dismiss"
        className="text-text-muted hover:text-text"
      >
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}
