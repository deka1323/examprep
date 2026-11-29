"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, RefreshCw } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Toggle,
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
const kindLabel = (kind: SourceKind) => KINDS.find((k) => k.value === kind)?.label ?? kind;

function every(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} days`;
}

type View = "all" | "errors" | "never" | "paused";
const col = columnHelper<Source>();

export default function SourcesPage() {
  const queryClient = useQueryClient();
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => api<Source[]>("/sources") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sources"] });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/sources/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const checkNow = useMutation({
    mutationFn: (id: string) => api(`/sources/${id}/check-now`, { method: "POST" }),
    onSuccess: refresh,
  });
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => sources.data ?? [], [sources.data]);
  const selected = rows.find((s) => s.id === openId) ?? null;

  const tests: Record<View, (s: Source) => boolean> = {
    all: () => true,
    errors: (s) => Boolean(s.lastError),
    never: (s) => s.isEnabled && !s.lastCrawledAt,
    paused: (s) => !s.isEnabled,
  };
  const pick = (target: View) => ({
    active: view === target,
    onClick: () => setView(view === target ? "all" : target),
  });

  const columns = useMemo<DataTableColumn<Source>[]>(
    () => [
      col.accessor("name", {
        header: "Source",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="max-w-xs min-w-48">
            <p className="font-semibold">{row.original.name}</p>
            <p className="truncate text-xs text-text-muted" title={row.original.url}>
              {row.original.url}
            </p>
          </div>
        ),
      }),
      col.accessor((s) => kindLabel(s.kind), {
        id: "kind",
        header: "Kind",
        meta: { filter: "select" },
      }),
      col.accessor("trust", {
        header: "Trust",
        meta: { align: "end" },
        cell: ({ getValue }) => `${Math.round(getValue() * 100)}%`,
      }),
      col.accessor("crawlEveryMinutes", {
        header: "Checked every",
        meta: { align: "end" },
        cell: ({ getValue }) => every(getValue()),
      }),
      col.accessor("lastCrawledAt", {
        header: "Last checked",
        sortFn: "datetime",
        cell: ({ getValue }) =>
          getValue() ? <When value={getValue()} /> : <Badge tone="warn">never</Badge>,
      }),
      col.accessor("lastChangedAt", {
        header: "Last change",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
      col.accessor((s) => s._count.documents, {
        id: "documents",
        header: "Documents",
        meta: { align: "end" },
      }),
      col.accessor((s) => (s.lastError ? "Error" : s.lastCrawledAt ? "OK" : "Not yet"), {
        id: "health",
        header: "Health",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.lastError ? (
            <Badge tone="bad">error</Badge>
          ) : row.original.lastCrawledAt ? (
            <Badge tone="good">ok</Badge>
          ) : (
            <Badge>not yet</Badge>
          ),
      }),
      col.accessor((s) => (s.isEnabled ? "On" : "Paused"), {
        id: "status",
        header: "Watching",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isEnabled}
            label={`Watch ${row.original.name}`}
            onChange={(isEnabled) => update.mutate({ id: row.original.id, body: { isEnabled } })}
          />
        ),
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the mutation's handler is stable
    [],
  );

  return (
    <>
      <PageHeader
        title="Sources"
        description="Sites the content engine watches. Official sites feed exam-date updates; textbooks, press releases and news feed the fact base. The engine respects each site's robots.txt."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Add a source
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "Watching",
            value: rows.filter((s) => s.isEnabled).length,
            hint: `${rows.filter((s) => s.kind === "OFFICIAL").length} official sites`,
            ...pick("all"),
          },
          {
            label: "Errors",
            value: rows.filter(tests.errors).length,
            hint: "last check failed",
            tone: rows.some(tests.errors) ? "bad" : undefined,
            ...pick("errors"),
          },
          {
            label: "Never checked",
            value: rows.filter(tests.never).length,
            hint: "waiting for the engine",
            tone: rows.some(tests.never) ? "warn" : undefined,
            ...pick("never"),
          },
          {
            label: "Documents stored",
            value: rows.reduce((n, s) => n + s._count.documents, 0).toLocaleString(),
            hint: "pages and PDFs read",
          },
          {
            label: "Paused",
            value: rows.filter(tests.paused).length,
            hint: "not watched",
            ...pick("paused"),
          },
        ]}
      />
      <ErrorNote error={update.error ?? checkNow.error} />
      <DataTable
        tableId="sources"
        columns={columns}
        data={rows.filter(tests[view])}
        getRowId={(s) => s.id}
        onRowClick={(s) => setOpenId(s.id)}
        rowLabel={(s) => s.name}
        searchPlaceholder="Search sources"
        isLoading={sources.isLoading}
        error={sources.error}
        onRetry={() => void sources.refetch()}
        exportName="sources"
        rowClassName={(s) => (s.isEnabled ? undefined : "text-text-muted")}
        empty={{
          title: "No sources yet",
          description:
            "Add the official notice pages first, for example the SLPRB and SLRC (ADRE) notice boards.",
        }}
      />
      {selected ? (
        <SourceModal
          source={selected}
          onClose={() => setOpenId(null)}
          onSave={(body) =>
            update.mutate({ id: selected.id, body }, { onSuccess: () => setOpenId(null) })
          }
          onCheck={() => checkNow.mutate(selected.id)}
          checking={checkNow.isPending}
          saving={update.isPending}
          error={update.error ?? checkNow.error}
        />
      ) : null}
      {adding ? <AddSourceModal onClose={() => setAdding(false)} onAdded={refresh} /> : null}
    </>
  );
}

function SourceModal({
  source,
  onClose,
  onSave,
  onCheck,
  checking,
  saving,
  error,
}: {
  source: Source;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
  onCheck: () => void;
  checking: boolean;
  saving: boolean;
  error: unknown;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      name: String(form.get("name")),
      kind: String(form.get("kind")),
      trust: Number(form.get("trust")) / 100,
      needsBrowser: form.get("needsBrowser") === "on",
    };
    const hours = Number(form.get("hours"));
    // Only send the interval when it changed (seeded textbooks are checked less often than the
    // form allows).
    if (Math.round(hours * 60) !== source.crawlEveryMinutes)
      body.crawlEveryMinutes = Math.round(hours * 60);
    onSave(body);
  }
  return (
    <Modal
      title={source.name}
      subtitle={kindLabel(source.kind)}
      badges={
        <>
          {source.isEnabled ? <Badge tone="good">Watching</Badge> : <Badge>Paused</Badge>}
          {source.lastError ? <Badge tone="bad">error</Badge> : null}
        </>
      }
      onClose={onClose}
      footer={
        <>
          <div className="mr-auto flex items-center gap-3 text-sm font-semibold">
            <Toggle
              checked={source.isEnabled}
              label={`Watch ${source.name}`}
              onChange={(isEnabled) => onSave({ isEnabled })}
            />
            <span>{source.isEnabled ? "Watching" : "Paused"}</span>
          </div>
          <Button onClick={onCheck} disabled={checking} title="Check at the next engine run">
            <RefreshCw size={15} aria-hidden />
            Check now
          </Button>
          <Button type="submit" form="source-form" variant="primary" disabled={saving}>
            Save
          </Button>
        </>
      }
    >
      <Section title="Status">
        <a
          href={source.url}
          target="_blank"
          rel="noreferrer noopener"
          className="mb-3 inline-flex items-center gap-1 text-sm break-all text-accent"
        >
          {source.url} <ExternalLink size={13} aria-hidden />
        </a>
        <Details
          columns={4}
          items={[
            { label: "Last checked", value: <When value={source.lastCrawledAt} /> },
            { label: "Last change", value: <When value={source.lastChangedAt} /> },
            { label: "Checked every", value: every(source.crawlEveryMinutes) },
            { label: "Documents", value: source._count.documents },
          ]}
        />
        {source.lastError ? (
          <p className="mt-3 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
            {source.lastError}
          </p>
        ) : null}
      </Section>
      <Section title="Settings">
        <ErrorNote error={error} />
        <form id="source-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <label>
            <Label>Name</Label>
            <Input name="name" defaultValue={source.name} required minLength={2} />
          </label>
          <label>
            <Label>Kind</Label>
            <Select name="kind" defaultValue={source.kind}>
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label} — {kind.hint}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label hint="how much its proposals are believed">Trust (%)</Label>
            <Input
              name="trust"
              type="number"
              min={0}
              max={100}
              defaultValue={Math.round(source.trust * 100)}
            />
          </label>
          <label>
            <Label hint="hours, up to 30 days">Check every</Label>
            <Input
              name="hours"
              type="number"
              min={0.25}
              step={0.25}
              defaultValue={Math.round((source.crawlEveryMinutes / 60) * 100) / 100}
            />
          </label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="needsBrowser" defaultChecked={source.needsBrowser} />
            Needs a browser (the site shows nothing without JavaScript)
          </label>
        </form>
      </Section>
    </Modal>
  );
}

function AddSourceModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/sources", { method: "POST", body }),
    onSuccess: () => {
      onAdded();
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      name: String(form.get("name")),
      kind: String(form.get("kind")),
      url: String(form.get("url")),
      crawlEveryMinutes: Number(form.get("hours")) * 60,
      needsBrowser: form.get("needsBrowser") === "on",
    });
  }
  return (
    <Modal
      size="md"
      title="Add a source"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-source" variant="primary" disabled={create.isPending}>
            Add source
          </Button>
        </>
      }
    >
      <ErrorNote error={create.error} />
      <form id="add-source" onSubmit={submit} className="grid gap-3">
        <label>
          <Label>Name</Label>
          <Input name="name" required minLength={2} placeholder="SLPRB Assam" autoFocus />
        </label>
        <label>
          <Label>Page to watch</Label>
          <Input name="url" type="url" required placeholder="https://…/notices" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <Label>Kind</Label>
            <Select name="kind" defaultValue="OFFICIAL">
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label hint="hours">Check every</Label>
            <Input name="hours" type="number" min={1} max={720} defaultValue={24} required />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="needsBrowser" />
          Needs a browser (the site shows nothing without JavaScript)
        </label>
      </form>
    </Modal>
  );
}
