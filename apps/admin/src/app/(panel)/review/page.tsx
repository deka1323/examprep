"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { questionDraftPayloadSchema } from "@examprep/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, Pencil, ThumbsDown, ThumbsUp, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { QuestionPreview } from "@/components/question-preview";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Kbd,
  Label,
  PageHeader,
  Select,
  Textarea,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { CheckResult, Draft, DraftStatus } from "@/lib/types";

const TABS: Array<{ status: DraftStatus; label: string }> = [
  { status: "NEEDS_REVIEW", label: "Needs review" },
  { status: "REJECTED_AUTO", label: "Auto-rejected" },
];

const CHECK_LABELS: Record<string, string> = {
  contract: "Format",
  facts: "Verified facts",
  duplicate: "Not a duplicate",
  blind: "Independent solve",
  math: "Computed answer",
};

export default function ReviewPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DraftStatus>("NEEDS_REVIEW");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  // While editing, the phone preview follows the editor.
  const [edited, setEdited] = useState<QuestionDraftPayload | null>(null);

  const queue = useQuery({
    queryKey: ["drafts", status],
    queryFn: () => api<{ items: Draft[]; total: number }>(`/drafts?status=${status}&limit=100`),
  });
  const items = useMemo(() => queue.data?.items ?? [], [queue.data]);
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

  // Shortcuts are off while the editor or the reject field is open. A ref (not state) so the
  // switch takes effect on the very next keystroke, before React re-renders: otherwise letters
  // typed straight after R could land as shortcuts ("a" would approve).
  const shortcutsOff = useRef(false);
  useEffect(() => {
    shortcutsOff.current = editing || rejecting;
  }, [editing, rejecting]);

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
            reject
          </span>
        }
      />

      <div className="mb-4 flex gap-1 border-b border-border" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.status}
            type="button"
            role="tab"
            aria-selected={status === tab.status}
            onClick={() => {
              setStatus(tab.status);
              setSelectedId(null);
            }}
            className={cx(
              "-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
              status === tab.status
                ? "border-accent text-text"
                : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {tab.label}
            {status === tab.status && queue.data ? (
              <span className="ml-1.5 text-text-muted">{queue.data.total}</span>
            ) : null}
          </button>
        ))}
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
        <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_minmax(0,380px)]">
          <Card className="max-h-[75dvh] overflow-y-auto p-1.5 xl:sticky xl:top-6 xl:self-start">
            <ul>
              {items.map((item, itemIndex) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cx(
                      "w-full rounded-lg px-3 py-2.5 text-left",
                      itemIndex === index ? "bg-surface-muted" : "hover:bg-surface-muted/60",
                    )}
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
    </>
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

/** Structured editor: fix wording, options, the key or the explanation, then approve. */
function DraftEditor({
  payload,
  pending,
  onCancel,
  onChange,
  onApprove,
}: {
  payload: QuestionDraftPayload;
  pending: boolean;
  onCancel: () => void;
  onChange: (payload: QuestionDraftPayload) => void;
  onApprove: (payload: QuestionDraftPayload) => void;
}) {
  const [draft, setDraft] = useState<QuestionDraftPayload>(() => structuredClone(payload));
  useEffect(() => onChange(draft), [draft, onChange]);
  const [error, setError] = useState<string | null>(null);
  const languages = (["en", "as"] as const).filter((lang) => draft.translations[lang]);

  function update(
    lang: "en" | "as",
    change: (t: NonNullable<QuestionDraftPayload["translations"]["en"]>) => void,
  ) {
    setDraft((current) => {
      const next = structuredClone(current);
      change(next.translations[lang]!);
      return next;
    });
  }

  function submit() {
    const result = questionDraftPayloadSchema.safeParse(draft);
    if (!result.success) {
      setError(
        result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      );
      return;
    }
    setError(null);
    onApprove(result.data);
  }

  return (
    <Card className="space-y-5 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Difficulty</Label>
          <Select
            value={draft.difficulty}
            onChange={(event) =>
              setDraft({
                ...draft,
                difficulty: event.target.value as QuestionDraftPayload["difficulty"],
              })
            }
          >
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </Select>
        </label>
        <label>
          <Label hint="same in both languages">Correct option</Label>
          <Select
            value={draft.correctOption}
            onChange={(event) => setDraft({ ...draft, correctOption: Number(event.target.value) })}
          >
            {draft.translations.en.options.map((option, index) => (
              <option key={index} value={index}>
                {String.fromCharCode(65 + index)}. {option}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {languages.map((lang) => {
        const t = draft.translations[lang]!;
        return (
          <fieldset key={lang} className="space-y-3" lang={lang}>
            <legend className="mb-1 text-sm font-bold">
              {lang === "en" ? "English" : "অসমীয়া (Assamese)"}
            </legend>
            <label className="block">
              <Label>Question</Label>
              <Textarea
                value={t.stem}
                className={lang === "as" ? "font-assamese" : undefined}
                onChange={(event) =>
                  update(lang, (x) => {
                    x.stem = event.target.value;
                  })
                }
              />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {t.options.map((option, index) => (
                <label key={index} className="block">
                  <Label>
                    Option {String.fromCharCode(65 + index)}
                    {index === draft.correctOption ? " ✓" : ""}
                  </Label>
                  <Input
                    value={option}
                    className={lang === "as" ? "font-assamese" : undefined}
                    onChange={(event) =>
                      update(lang, (x) => {
                        x.options[index] = event.target.value;
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <label className="block">
              <Label>Explanation</Label>
              <Textarea
                value={t.explanation ?? ""}
                className={cx("min-h-28", lang === "as" && "font-assamese")}
                onChange={(event) =>
                  update(lang, (x) => {
                    x.explanation = event.target.value || undefined;
                  })
                }
              />
            </label>
          </fieldset>
        );
      })}
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <Button variant="primary" onClick={submit} disabled={pending}>
          Save & approve
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
