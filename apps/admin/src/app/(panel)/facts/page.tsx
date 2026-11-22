"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Trash2 } from "lucide-react";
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
  Textarea,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { Fact, FactTopic } from "@/lib/types";

type Status = "unverified" | "verified" | "all";

export default function FactsPage() {
  const topics = useQuery({
    queryKey: ["fact-topics"],
    queryFn: () => api<FactTopic[]>("/fact-topics"),
  });
  const [topicId, setTopicId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("unverified");
  const current = topicId ?? topics.data?.[0]?.id ?? null;
  const unverifiedTotal =
    topics.data?.reduce((sum, topic) => sum + topic.facts - topic.verified, 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Fact base"
        description="GK and current-affairs questions are written only from facts verified here, never from the model's memory. Check each fact against its source, fix the wording if needed, then verify."
        actions={unverifiedTotal ? <Badge tone="warn">{unverifiedTotal} to check</Badge> : null}
      />
      <ErrorNote error={topics.error} />
      <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        <Card className="h-fit max-h-[75dvh] overflow-y-auto p-1.5">
          {topics.data?.map((topic) => (
            <button
              key={topic.id}
              type="button"
              onClick={() => setTopicId(topic.id)}
              className={cx(
                "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm",
                current === topic.id
                  ? "bg-surface-muted font-semibold"
                  : "hover:bg-surface-muted/60",
              )}
              style={{ paddingLeft: 12 + (topic.depth - 1) * 14 }}
            >
              <span className="min-w-0 flex-1">
                {topic.nameEn}
                <span className="block truncate text-xs font-normal text-text-muted">
                  {topic.path}
                </span>
              </span>
              {topic.facts - topic.verified > 0 ? (
                <Badge tone="warn">{topic.facts - topic.verified}</Badge>
              ) : null}
              <span className="text-xs text-text-muted tabular-nums" title="verified facts">
                {topic.verified}
              </span>
            </button>
          ))}
        </Card>
        {current ? <FactList topicId={current} status={status} setStatus={setStatus} /> : null}
      </div>
    </>
  );
}

function FactList({
  topicId,
  status,
  setStatus,
}: {
  topicId: string;
  status: Status;
  setStatus: (s: Status) => void;
}) {
  const queryClient = useQueryClient();
  const facts = useQuery({
    queryKey: ["facts", topicId, status],
    queryFn: () => api<Fact[]>(`/facts?topicId=${topicId}&status=${status}`),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["facts", topicId] });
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
    const form = new FormData(event.currentTarget);
    create.mutate(
      {
        topicId,
        statementEn: String(form.get("statement")),
        sourceUrl: String(form.get("sourceUrl")),
      },
      { onSuccess: () => (event.target as HTMLFormElement).reset() },
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex gap-1 border-b border-border" role="tablist">
        {(["unverified", "verified", "all"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={status === tab}
            onClick={() => setStatus(tab)}
            className={cx(
              "-mb-px border-b-2 px-3 py-2 text-sm font-semibold capitalize",
              status === tab
                ? "border-accent"
                : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {tab === "unverified" ? "To check" : tab}
          </button>
        ))}
      </div>
      <ErrorNote error={facts.error ?? patch.error ?? remove.error ?? create.error} />
      {facts.data?.length === 0 ? (
        <EmptyState title={status === "unverified" ? "Nothing to check here" : "No facts yet"}>
          Facts arrive from textbook, press and news sources after each engine run, or add one
          below.
        </EmptyState>
      ) : null}
      <ul className="space-y-2">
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
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setEditing(fact.id)}
                    title="Edit"
                  >
                    <p className={cx(!fact.verifiedAt && "font-medium")}>{fact.statementEn}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                      {fact.verifiedAt ? (
                        <Badge tone="good">verified</Badge>
                      ) : (
                        <Badge tone="warn">to check</Badge>
                      )}
                      {fact.recheckAfter ? (
                        <span>recheck after {fact.recheckAfter.slice(0, 10)}</span>
                      ) : null}
                    </p>
                  </button>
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
                  {!fact.verifiedAt ? (
                    <Button
                      variant="primary"
                      onClick={() => patch.mutate({ id: fact.id, body: { verified: true } })}
                    >
                      <Check size={15} aria-hidden /> Verify
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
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
      <Card className="p-4">
        <form onSubmit={add} className="grid gap-3">
          <label>
            <Label hint="one self-contained sentence">Add a verified fact</Label>
            <Textarea
              name="statement"
              required
              minLength={20}
              placeholder="The Battle of Saraighat was fought in 1671 on the Brahmaputra near Guwahati."
            />
          </label>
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
      </Card>
    </div>
  );
}
