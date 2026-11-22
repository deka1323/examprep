"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Textarea,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { ContentItem, ContentKind } from "@/lib/types";

type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";
const KIND_LABELS: Record<ContentKind, string> = {
  TIP: "Tip",
  MOTIVATION: "Motivation",
  REMINDER: "Reminder (push)",
  STUDY_HACK: "Study hack",
  EXAM_STRATEGY: "Exam strategy",
};
const limit = (kind: ContentKind) => (kind === "REMINDER" ? 120 : 280);

export default function ContentPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>("DRAFT");
  const [kind, setKind] = useState<ContentKind | "">("");
  const [editing, setEditing] = useState<string | null>(null);
  const items = useQuery({
    queryKey: ["content", status, kind],
    queryFn: () =>
      api<{ items: ContentItem[]; counts: Record<string, number> }>(
        `/content-items?status=${status}${kind ? `&kind=${kind}` : ""}`,
      ),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["content"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/content-items/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/content-items", { method: "POST", body }),
    onSuccess: refresh,
  });

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate(
      {
        kind: form.get("kind"),
        language: form.get("language"),
        body: String(form.get("body")),
        tags: String(form.get("tags") || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      },
      { onSuccess: () => (event.target as HTMLFormElement).reset() },
    );
  }

  return (
    <>
      <PageHeader
        title="Tips & reminders"
        description="Messages for the home screen and push notifications, in Assamese and English. The engine drafts a fresh batch every week; approve the ones that sound right."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 border-b border-border">
        <div className="flex gap-1" role="tablist">
          {(["DRAFT", "PUBLISHED", "ARCHIVED"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={status === tab}
              onClick={() => setStatus(tab)}
              className={cx(
                "-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
                status === tab
                  ? "border-accent"
                  : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {tab === "DRAFT" ? "To review" : tab === "PUBLISHED" ? "Live" : "Archived"}
              <span className="ml-1.5 text-text-muted">{items.data?.counts[tab] ?? 0}</span>
            </button>
          ))}
        </div>
        <Select
          className="mb-2 ml-auto w-48"
          value={kind}
          onChange={(event) => setKind(event.target.value as ContentKind | "")}
          aria-label="Kind"
        >
          <option value="">All kinds</option>
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      <ErrorNote error={items.error ?? patch.error ?? create.error} />
      {items.data?.items.length === 0 ? (
        <EmptyState title="Nothing here">
          New drafts arrive with the weekly engine run, or add one below.
        </EmptyState>
      ) : null}
      <ul className="grid gap-2 md:grid-cols-2">
        {items.data?.items.map((item) => (
          <li key={item.id}>
            <Card className="h-full p-3">
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <Badge>{KIND_LABELS[item.kind]}</Badge>
                <Badge tone={item.language === "AS" ? "accent" : "neutral"}>
                  {item.language === "AS" ? "অসমীয়া" : "English"}
                </Badge>
                {item.tags.map((tag) => (
                  <span key={tag} className="text-xs text-text-muted">
                    #{tag}
                  </span>
                ))}
              </div>
              {editing === item.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    patch.mutate({
                      id: item.id,
                      body: {
                        body: String(form.get("body")),
                        ...(form.get("andApprove") ? { status: "PUBLISHED" } : {}),
                      },
                    });
                  }}
                >
                  <Textarea
                    name="body"
                    defaultValue={item.body}
                    maxLength={limit(item.kind)}
                    className={item.language === "AS" ? "font-assamese" : undefined}
                    autoFocus
                  />
                  <div className="flex items-center gap-2">
                    <Button type="submit" variant="primary">
                      Save
                    </Button>
                    {item.status !== "PUBLISHED" ? (
                      <label className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" name="andApprove" defaultChecked /> and approve
                      </label>
                    ) : null}
                    <Button variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="w-full text-left"
                    onClick={() => setEditing(item.id)}
                    title="Edit"
                  >
                    {item.title ? <p className="font-semibold">{item.title}</p> : null}
                    <p
                      lang={item.language === "AS" ? "as" : "en"}
                      className={cx(
                        "whitespace-pre-line",
                        item.language === "AS" && "font-assamese",
                      )}
                    >
                      {item.body}
                    </p>
                    <p className="mt-1 text-xs text-text-muted">
                      {item.body.length}/{limit(item.kind)} characters
                    </p>
                  </button>
                  <div className="mt-2 flex gap-1">
                    {item.status !== "PUBLISHED" ? (
                      <Button
                        variant="primary"
                        onClick={() => patch.mutate({ id: item.id, body: { status: "PUBLISHED" } })}
                      >
                        <Check size={15} aria-hidden /> Approve
                      </Button>
                    ) : null}
                    {item.status !== "ARCHIVED" ? (
                      <Button
                        variant="ghost"
                        onClick={() => patch.mutate({ id: item.id, body: { status: "ARCHIVED" } })}
                      >
                        Archive
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        onClick={() => patch.mutate({ id: item.id, body: { status: "DRAFT" } })}
                      >
                        Restore
                      </Button>
                    )}
                  </div>
                </>
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Card className="mt-6 p-4">
        <form
          onSubmit={add}
          className="grid gap-3 md:grid-cols-[0.8fr_0.6fr_2fr_1fr_auto] md:items-end"
        >
          <label>
            <Label>Kind</Label>
            <Select name="kind" defaultValue="TIP">
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label>Language</Label>
            <Select name="language" defaultValue="AS">
              <option value="AS">অসমীয়া</option>
              <option value="EN">English</option>
            </Select>
          </label>
          <label>
            <Label>Message</Label>
            <Input name="body" required minLength={5} maxLength={280} />
          </label>
          <label>
            <Label hint="comma separated">Tags</Label>
            <Input name="tags" placeholder="exam_near, morning" />
          </label>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            Add (live)
          </Button>
        </form>
      </Card>
    </>
  );
}
