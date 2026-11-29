"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Progress, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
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
const STATUS_LABEL: Record<Status, string> = {
  DRAFT: "To review",
  PUBLISHED: "Live",
  ARCHIVED: "Archived",
};
const KIND_LABELS: Record<ContentKind, string> = {
  TIP: "Tip",
  MOTIVATION: "Motivation",
  REMINDER: "Reminder (push)",
  STUDY_HACK: "Study hack",
  EXAM_STRATEGY: "Exam strategy",
};
const limit = (kind: ContentKind) => (kind === "REMINDER" ? 120 : 280);
const languageLabel = (item: ContentItem) => (item.language === "AS" ? "অসমীয়া" : "English");

const col = columnHelper<ContentItem>();

function usePatch(onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/content-items/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["content"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      onDone?.();
    },
  });
}

export default function ContentPage() {
  const [status, setStatus] = useState<Status>("DRAFT");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const items = useQuery({
    queryKey: ["content", status],
    queryFn: () =>
      api<{ items: ContentItem[]; counts: Record<string, number> }>(
        `/content-items?status=${status}`,
      ),
  });
  const quick = usePatch();
  const rows = useMemo(() => items.data?.items ?? [], [items.data]);
  const counts = items.data?.counts ?? {};
  const selected = rows.find((i) => i.id === openId) ?? null;

  const columns = useMemo<DataTableColumn<ContentItem>[]>(
    () => [
      col.accessor("body", {
        header: "Message",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="max-w-lg min-w-64">
            {row.original.title ? <p className="font-semibold">{row.original.title}</p> : null}
            <p
              lang={row.original.language === "AS" ? "as" : "en"}
              className={cx("line-clamp-2", row.original.language === "AS" && "font-assamese")}
            >
              {row.original.body}
            </p>
          </div>
        ),
      }),
      col.accessor((i) => KIND_LABELS[i.kind], {
        id: "kind",
        header: "Kind",
        meta: { filter: "select" },
      }),
      col.accessor(languageLabel, {
        id: "language",
        header: "Language",
        meta: { filter: "select" },
      }),
      col.accessor((i) => i.tags.join(", "), {
        id: "tags",
        header: "Tags",
        cell: ({ row }) => (
          <span className="text-xs text-text-muted">
            {row.original.tags.map((t) => `#${t}`).join(" ") || "—"}
          </span>
        ),
      }),
      col.accessor((i) => (i.isGenerated ? "Engine" : "Staff"), {
        id: "author",
        header: "Written by",
        meta: { filter: "select" },
      }),
      col.accessor((i) => i.body.length, {
        id: "length",
        header: "Length",
        meta: { align: "end" },
        cell: ({ row }) => {
          const over = row.original.body.length > limit(row.original.kind);
          return (
            <span className={cx("tabular-nums", over && "font-semibold text-wrong")}>
              {row.original.body.length}/{limit(row.original.kind)}
            </span>
          );
        },
      }),
      col.accessor("createdAt", {
        header: "Added",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
      col.display({
        id: "action",
        header: "",
        meta: { label: "Quick action", align: "end" },
        cell: ({ row }) =>
          row.original.status === "DRAFT" ? (
            <Button
              variant="primary"
              className="h-8"
              disabled={quick.isPending}
              onClick={(event) => {
                event.stopPropagation();
                quick.mutate({ id: row.original.id, body: { status: "PUBLISHED" } });
              }}
            >
              <Check size={14} aria-hidden /> Approve
            </Button>
          ) : null,
      }),
    ],
    [quick],
  );

  const tab = (s: Status, hint: string, tone?: "good" | "warn") => ({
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
        title="Tips & reminders"
        description="Messages for the home screen and push notifications, in Assamese and English. The engine drafts a fresh batch every week; approve the ones that sound right, or open one to edit it."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Add a message
          </Button>
        }
      />
      <StatStrip
        items={[
          tab("DRAFT", "drafts waiting for you", "warn"),
          tab("PUBLISHED", "shown to students", "good"),
          tab("ARCHIVED", "kept, not shown"),
        ]}
      />
      <ErrorNote error={quick.error} />
      <DataTable
        key={status}
        tableId="content-items"
        columns={columns}
        data={rows}
        getRowId={(i) => i.id}
        onRowClick={(i) => setOpenId(i.id)}
        rowLabel={(i) => `${KIND_LABELS[i.kind]}: ${i.body.slice(0, 40)}`}
        initialSorting={[{ id: "createdAt", desc: true }]}
        searchPlaceholder="Search messages"
        isLoading={items.isLoading}
        error={items.error}
        onRetry={() => void items.refetch()}
        exportName={`messages-${STATUS_LABEL[status].toLowerCase().replace(" ", "-")}`}
        empty={{
          title: status === "DRAFT" ? "Nothing to review" : "Nothing here",
          description: "New drafts arrive with the weekly engine run, or add a message yourself.",
        }}
      />
      {selected ? (
        <ContentModal key={selected.id} item={selected} onClose={() => setOpenId(null)} />
      ) : null}
      {adding ? <AddContentModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function ContentModal({ item, onClose }: { item: ContentItem; onClose: () => void }) {
  const patch = usePatch(onClose);
  const [body, setBody] = useState(item.body);
  const changed = body !== item.body;
  const save = (extra: Record<string, unknown> = {}) =>
    patch.mutate({ id: item.id, body: { ...(changed ? { body } : {}), ...extra } });

  return (
    <Modal
      size="md"
      title={KIND_LABELS[item.kind]}
      subtitle={item.isGenerated ? "Drafted by the engine" : "Written by staff"}
      badges={
        <>
          <Badge
            tone={
              item.status === "PUBLISHED" ? "good" : item.status === "DRAFT" ? "warn" : "neutral"
            }
          >
            {STATUS_LABEL[item.status].toLowerCase()}
          </Badge>
          <Badge>{languageLabel(item)}</Badge>
        </>
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={patch.error} />
          {item.status !== "ARCHIVED" ? (
            <Button
              variant="ghost"
              disabled={patch.isPending}
              onClick={() => save({ status: "ARCHIVED" })}
            >
              Archive
            </Button>
          ) : (
            <Button
              variant="ghost"
              disabled={patch.isPending}
              onClick={() => save({ status: "DRAFT" })}
            >
              Restore to review
            </Button>
          )}
          {changed ? (
            <Button disabled={patch.isPending} onClick={() => save()}>
              Save
            </Button>
          ) : null}
          {item.status !== "PUBLISHED" ? (
            <Button
              variant="primary"
              disabled={patch.isPending || body.length > limit(item.kind)}
              onClick={() => save({ status: "PUBLISHED" })}
            >
              <Check size={15} aria-hidden />
              {changed ? "Save and approve" : "Approve"}
            </Button>
          ) : null}
        </>
      }
    >
      <label>
        <Label
          hint={item.kind === "REMINDER" ? "push notifications are cut off past 120" : undefined}
        >
          Message
        </Label>
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={5}
          lang={item.language === "AS" ? "as" : "en"}
          className={item.language === "AS" ? "font-assamese" : undefined}
        />
      </label>
      <div className="mt-2 flex items-center gap-3">
        <div className="flex-1">
          <Progress
            value={body.length}
            max={limit(item.kind)}
            showText={false}
            tone={body.length > limit(item.kind) ? "bad" : "accent"}
          />
        </div>
        <span className="text-xs text-text-muted tabular-nums">
          {body.length}/{limit(item.kind)} characters
        </span>
      </div>
      {item.tags.length ? (
        <p className="mt-3 text-sm text-text-muted">
          Shown when: {item.tags.map((t) => `#${t}`).join(" ")}
        </p>
      ) : null}
    </Modal>
  );
}

function AddContentModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ContentKind>("TIP");
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/content-items", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["content"] });
      onClose();
    },
  });

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      kind,
      language: form.get("language"),
      body: String(form.get("body")),
      tags: String(form.get("tags") || "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    });
  }

  return (
    <Modal
      size="md"
      title="Add a message"
      subtitle="Messages you add go live straight away."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={create.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-content" variant="primary" disabled={create.isPending}>
            Add (live)
          </Button>
        </>
      }
    >
      <form id="add-content" onSubmit={add} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Kind</Label>
          <Select value={kind} onChange={(event) => setKind(event.target.value as ContentKind)}>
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
        <label className="sm:col-span-2">
          <Label hint={`up to ${limit(kind)} characters`}>Message</Label>
          <Textarea name="body" required minLength={5} maxLength={limit(kind)} rows={4} />
        </label>
        <label className="sm:col-span-2">
          <Label hint="comma separated">Tags</Label>
          <Input name="tags" placeholder="exam_near, morning" />
        </label>
      </form>
    </Modal>
  );
}
