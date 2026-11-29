"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CornerDownRight, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Progress, Section, StatStrip, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Textarea,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { Fact, FactTopic } from "@/lib/types";

type Status = "unverified" | "verified" | "all";
type View = "all" | "toCheck" | "blocked" | "ready";

const toCheck = (t: FactTopic) => t.facts - t.verified;
/** What the engine can do with a topic: it writes GK questions only from verified facts. */
const readiness = (t: FactTopic) =>
  t.verified > 0
    ? toCheck(t) > 0
      ? "Ready, more to check"
      : "Ready"
    : t.facts
      ? "Needs checking"
      : "No facts";
const READINESS_TONE = {
  Ready: "good",
  "Ready, more to check": "good",
  "Needs checking": "warn",
  "No facts": "bad",
} as const;
const area = (t: FactTopic) => t.path.split(/[./]/)[0] ?? t.path;

const col = columnHelper<FactTopic>();

export default function FactsPage() {
  const topics = useQuery({
    queryKey: ["fact-topics"],
    queryFn: () => api<FactTopic[]>("/fact-topics"),
  });
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => topics.data ?? [], [topics.data]);
  const selected = rows.find((t) => t.id === openId) ?? null;

  const tests: Record<View, (t: FactTopic) => boolean> = {
    all: () => true,
    toCheck: (t) => toCheck(t) > 0,
    blocked: (t) => t.isActive && t.verified === 0,
    ready: (t) => t.verified > 0,
  };
  const shown = rows.filter(tests[view]);
  const facts = rows.reduce((n, t) => n + t.facts, 0);
  const verified = rows.reduce((n, t) => n + t.verified, 0);
  const stat = (
    label: string,
    target: View,
    value: number,
    hint: string,
    tone?: "good" | "warn" | "bad",
  ) => ({
    label,
    value,
    hint,
    tone: value ? tone : undefined,
    active: view === target,
    onClick: () => setView(view === target ? "all" : target),
  });

  const columns = useMemo<DataTableColumn<FactTopic>[]>(
    () => [
      col.accessor("nameEn", {
        header: "Topic",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div
            className="flex min-w-48 items-start gap-1.5"
            style={{ paddingLeft: (row.original.depth - 1) * 16 }}
          >
            {row.original.depth > 1 ? (
              <CornerDownRight size={14} className="mt-1 shrink-0 text-text-muted" aria-hidden />
            ) : null}
            <div>
              <p className={cx("font-semibold", !row.original.isActive && "text-text-muted")}>
                {row.original.nameEn}
              </p>
              <p className="text-xs text-text-muted">{row.original.path}</p>
            </div>
          </div>
        ),
      }),
      col.accessor(area, { id: "area", header: "Area", meta: { filter: "select" } }),
      col.accessor(readiness, {
        id: "readiness",
        header: "For the engine",
        meta: { filter: "select" },
        cell: ({ getValue }) => (
          <Badge tone={READINESS_TONE[getValue() as keyof typeof READINESS_TONE]}>
            {getValue().toLowerCase()}
          </Badge>
        ),
      }),
      col.accessor("facts", { header: "Facts", meta: { align: "end" } }),
      col.accessor("verified", { header: "Verified", meta: { align: "end" } }),
      col.accessor(toCheck, {
        id: "toCheck",
        header: "To check",
        meta: { align: "end" },
        cell: ({ getValue }) =>
          getValue() ? (
            <Badge tone="warn">{getValue()}</Badge>
          ) : (
            <span className="text-text-muted">0</span>
          ),
      }),
      col.accessor((t) => (t.facts ? t.verified / t.facts : 0), {
        id: "share",
        header: "Checked",
        meta: { csv: (v) => Math.round(Number(v) * 100) },
        cell: ({ row }) => <Progress value={row.original.verified} max={row.original.facts} />,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Fact base"
        description="GK and current-affairs questions are written only from facts verified here, never from the model's memory. Open a topic to check its facts against their sources, fix the wording, and verify."
      />
      <ErrorNote error={topics.error} />
      <StatStrip
        items={[
          { label: "Facts", value: facts, hint: `across ${rows.length} topics` },
          {
            label: "Verified",
            value: verified,
            hint: facts ? `${Math.round((verified / facts) * 100)}% of all facts` : "none yet",
            tone: "good",
          },
          stat("To check", "toCheck", facts - verified, "facts waiting for you", "warn"),
          stat(
            "Topics ready",
            "ready",
            rows.filter(tests.ready).length,
            "the engine can write from",
            "good",
          ),
          stat(
            "Topics blocked",
            "blocked",
            rows.filter(tests.blocked).length,
            "no verified fact yet",
            "bad",
          ),
        ]}
      />
      <DataTable
        tableId="fact-topics"
        columns={columns}
        data={shown}
        getRowId={(t) => t.id}
        onRowClick={(t) => setOpenId(t.id)}
        rowLabel={(t) => `${t.nameEn} facts`}
        rowClassName={(t) => (t.isActive ? undefined : "opacity-60")}
        searchPlaceholder="Search topics"
        isLoading={topics.isLoading}
        error={topics.error}
        onRetry={() => void topics.refetch()}
        exportName="fact-base"
        empty={{
          title: view === "all" ? "No GK or current-affairs topics" : "No topics in this view",
          description:
            view === "all"
              ? "Add topics under the GK and Current affairs subjects first."
              : "Click the highlighted number again to show every topic.",
        }}
      />
      {selected ? <TopicFactsModal topic={selected} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function TopicFactsModal({ topic, onClose }: { topic: FactTopic; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>(toCheck(topic) ? "unverified" : "all");
  const facts = useQuery({
    queryKey: ["facts", topic.id, status],
    queryFn: () => api<Fact[]>(`/facts?topicId=${topic.id}&status=${status}`),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["facts", topic.id] });
    void queryClient.invalidateQueries({ queryKey: ["fact-topics"] });
  };
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/facts/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/facts/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/facts", { method: "POST", body }),
    onSuccess: refresh,
  });
  const [editing, setEditing] = useState<string | null>(null);

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    create.mutate(
      {
        topicId: topic.id,
        statementEn: String(form.get("statement")),
        sourceUrl: String(form.get("sourceUrl")),
      },
      { onSuccess: () => formEl.reset() },
    );
  }

  return (
    <Modal
      size="xl"
      title={topic.nameEn}
      subtitle={topic.path}
      badges={
        <Badge tone={READINESS_TONE[readiness(topic)]}>{readiness(topic).toLowerCase()}</Badge>
      }
      onClose={onClose}
    >
      <div className="mb-4 flex items-center gap-4">
        <div className="flex-1">
          <Progress value={topic.verified} max={topic.facts} />
        </div>
        <p className="text-sm text-text-muted">
          {topic.verified} of {topic.facts} verified
        </p>
      </div>
      <Tabs<Status>
        label="Facts"
        value={status}
        onChange={setStatus}
        tabs={[
          { id: "unverified", label: "To check", count: toCheck(topic) },
          { id: "verified", label: "Verified", count: topic.verified },
          { id: "all", label: "All", count: topic.facts },
        ]}
      />
      <ErrorNote error={facts.error ?? patch.error ?? remove.error ?? create.error} />
      {facts.isLoading ? (
        <p className="py-6 text-center text-sm text-text-muted">Loading…</p>
      ) : null}
      {facts.data?.length === 0 ? (
        <EmptyState title={status === "unverified" ? "Nothing to check here" : "No facts yet"}>
          Facts arrive from textbook, press and news sources after each engine run, or add one
          below.
        </EmptyState>
      ) : null}
      <ul className="mb-6 space-y-2">
        {facts.data?.map((fact) => (
          <li key={fact.id}>
            <Card className="p-3">
              {editing === fact.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    patch.mutate(
                      {
                        id: fact.id,
                        body: {
                          statementEn: String(form.get("statement")),
                          ...(form.get("andVerify") ? { verified: true } : {}),
                        },
                      },
                      { onSuccess: () => setEditing(null) },
                    );
                  }}
                >
                  <Textarea
                    name="statement"
                    defaultValue={fact.statementEn}
                    required
                    minLength={20}
                    autoFocus
                  />
                  <div className="flex items-center gap-2">
                    <Button type="submit" variant="primary">
                      Save
                    </Button>
                    <label className="flex items-center gap-1.5 text-sm">
                      <input type="checkbox" name="andVerify" defaultChecked={!fact.verifiedAt} />{" "}
                      and verify
                    </label>
                    <Button variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className={cx(!fact.verifiedAt && "font-medium")}>{fact.statementEn}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      {fact.verifiedAt ? (
                        <Badge tone="good">verified</Badge>
                      ) : (
                        <Badge tone="warn">to check</Badge>
                      )}
                      <span>
                        added <When value={fact.createdAt} />
                      </span>
                      {fact.sourceDocument?.title ? (
                        <span>· {fact.sourceDocument.title}</span>
                      ) : null}
                      {fact.recheckAfter ? (
                        <span>· recheck after {fact.recheckAfter.slice(0, 10)}</span>
                      ) : null}
                    </p>
                  </div>
                  {fact.sourceUrl ? (
                    <a
                      href={fact.sourceUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      title="Open the source"
                      className="rounded p-1.5 text-text-muted hover:bg-surface-muted hover:text-accent"
                    >
                      <ExternalLink size={16} aria-hidden />
                      <span className="sr-only">Open the source</span>
                    </a>
                  ) : null}
                  <button
                    type="button"
                    title="Edit"
                    onClick={() => setEditing(fact.id)}
                    className="rounded p-1.5 text-text-muted hover:bg-surface-muted hover:text-text"
                  >
                    <Pencil size={16} aria-hidden />
                    <span className="sr-only">Edit</span>
                  </button>
                  {!fact.verifiedAt ? (
                    <Button
                      variant="primary"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: fact.id, body: { verified: true } })}
                    >
                      <Check size={15} aria-hidden /> Verify
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: fact.id, body: { verified: false } })}
                    >
                      Unverify
                    </Button>
                  )}
                  <button
                    type="button"
                    title="Delete"
                    className="rounded p-1.5 text-text-muted hover:bg-wrong-surface hover:text-wrong"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Delete this fact? Questions already written from it are not affected.",
                        )
                      )
                        remove.mutate(fact.id);
                    }}
                  >
                    <Trash2 size={16} aria-hidden />
                    <span className="sr-only">Delete</span>
                  </button>
                </div>
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Section
        title="Add a verified fact"
        description="One self-contained sentence, with its source."
      >
        <form onSubmit={add} className="grid gap-3">
          <Textarea
            name="statement"
            required
            minLength={20}
            aria-label="Fact"
            placeholder="The Battle of Saraighat was fought in 1671 on the Brahmaputra near Guwahati."
          />
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-64 flex-1">
              <Label>Source</Label>
              <Input name="sourceUrl" type="url" required placeholder="https://…" />
            </label>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              Add fact
            </Button>
          </div>
        </form>
      </Section>
    </Modal>
  );
}
