"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw } from "lucide-react";
import type { FormEvent } from "react";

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
} from "@/components/ui";
import { api } from "@/lib/api";
import type { Source, SourceKind } from "@/lib/types";

const KINDS: Array<{ value: SourceKind; label: string; hint: string }> = [
  {
    value: "OFFICIAL",
    label: "Official",
    hint: "recruitment board sites: exam dates are read from these",
  },
  { value: "GOVERNMENT_PRESS", label: "Government press", hint: "press releases: facts for GK" },
  { value: "TEXTBOOK", label: "Textbook", hint: "SEBA/NCERT chapters: facts for GK" },
  { value: "NEWS", label: "News", hint: "facts for current affairs" },
  {
    value: "AGGREGATOR",
    label: "Job aggregator",
    hint: "early signals; proposals get lower confidence",
  },
];

function ago(value: string | null) {
  if (!value) return "never";
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

export default function SourcesPage() {
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => api<Source[]>("/sources") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sources"] });
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/sources", { method: "POST", body }),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/sources/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const checkNow = useMutation({
    mutationFn: (id: string) => api(`/sources/${id}/check-now`, { method: "POST" }),
    onSuccess: refresh,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate(
      {
        name: String(form.get("name")),
        kind: String(form.get("kind")),
        url: String(form.get("url")),
        crawlEveryMinutes: Number(form.get("hours")) * 60,
      },
      { onSuccess: () => (event.target as HTMLFormElement).reset() },
    );
  }

  return (
    <>
      <PageHeader
        title="Sources"
        description="Sites the content engine watches. Official sites feed exam-date updates; textbooks, press releases and news feed the fact base. The engine respects each site's robots.txt."
      />
      <Card className="mb-6 p-4">
        <form
          onSubmit={submit}
          className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.6fr_0.9fr_0.6fr_auto]"
        >
          <label>
            <Label>Name</Label>
            <Input name="name" required minLength={2} placeholder="SLPRB Assam" />
          </label>
          <label>
            <Label>Page to watch</Label>
            <Input name="url" type="url" required placeholder="https://…/notices" />
          </label>
          <label>
            <Label>Kind</Label>
            <Select name="kind" defaultValue="OFFICIAL">
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value} title={kind.hint}>
                  {kind.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label hint="hours">Check every</Label>
            <Input name="hours" type="number" min={1} max={720} defaultValue={24} required />
          </label>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            Add source
          </Button>
        </form>
      </Card>
      <ErrorNote error={sources.error ?? create.error ?? update.error ?? checkNow.error} />
      {sources.data?.length === 0 ? (
        <EmptyState title="No sources yet">
          Add the official notice pages first, for example the SLPRB and SLRC (ADRE) notice boards.
        </EmptyState>
      ) : null}
      <div className="space-y-2">
        {sources.data?.map((source) => (
          <Card key={source.id} className={`p-4 ${source.isEnabled ? "" : "opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-semibold">
                  {source.name}
                  <Badge>{KINDS.find((k) => k.value === source.kind)?.label ?? source.kind}</Badge>
                  {source.lastError ? <Badge tone="bad">error</Badge> : null}
                </p>
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-xs break-all text-text-muted hover:text-accent"
                >
                  {source.url} <ExternalLink size={11} aria-hidden />
                </a>
              </div>
              <div className="text-right text-xs text-text-muted">
                <p>
                  checked {ago(source.lastCrawledAt)} · changed {ago(source.lastChangedAt)}
                </p>
                <p>
                  every {Math.round(source.crawlEveryMinutes / 60)} h · trust {source.trust} ·{" "}
                  {source._count.documents} documents
                </p>
              </div>
              <Button
                variant="ghost"
                title="Check at the next engine run"
                onClick={() => checkNow.mutate(source.id)}
              >
                <RefreshCw size={15} aria-hidden /> Check now
              </Button>
              <Button
                variant="ghost"
                onClick={() =>
                  update.mutate({ id: source.id, body: { isEnabled: !source.isEnabled } })
                }
              >
                {source.isEnabled ? "Pause" : "Resume"}
              </Button>
            </div>
            {source.lastError ? (
              <p className="mt-2 rounded-lg bg-wrong-surface px-3 py-1.5 text-xs text-wrong">
                {source.lastError}
              </p>
            ) : null}
          </Card>
        ))}
      </div>
    </>
  );
}
