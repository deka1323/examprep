"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, RotateCcw } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Progress, Section, StatStrip, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";

import { PaperPicker, paperLabel } from "@/components/paper-picker";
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
} from "@/components/ui";
import { api } from "@/lib/api";
import type {
  QuestionFormatName,
  ReferenceCollection,
  ReferenceCoverageRow,
  ReferenceQuestion,
  ReferenceRights,
  ReferenceSourceKind,
} from "@/lib/types";

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

const KINDS: Array<[ReferenceSourceKind, string]> = [
  ["OFFICIAL_PAPER", "Official exam paper"],
  ["TEACHER", "Teacher"],
  ["COACHING", "Coaching centre"],
  ["PRACTICE_SITE", "Practice website"],
  ["TEXTBOOK", "Textbook"],
  ["OTHER", "Other"],
];
const kindLabel = Object.fromEntries(KINDS) as Record<ReferenceSourceKind, string>;

const RIGHTS: Array<[ReferenceRights, string, string]> = [
  ["OFFICIAL", "Official", "A government exam paper."],
  ["OWNED", "Ours", "Written for us, with the rights assigned (e.g. a contracted teacher)."],
  [
    "LICENSED",
    "Licensed",
    "Used under a licence or written permission. Put the terms in the notes.",
  ],
  [
    "STYLE_ONLY",
    "Style only",
    "Public material we have no rights to: a private style reference, never copied.",
  ],
];
const rightsTone = {
  OFFICIAL: "good",
  OWNED: "good",
  LICENSED: "accent",
  STYLE_ONLY: "warn",
} as const;
const rightsLabel = Object.fromEntries(RIGHTS.map(([value, label]) => [value, label])) as Record<
  ReferenceRights,
  string
>;

const FORMATS: Array<[QuestionFormatName, string]> = [
  ["SINGLE_CHOICE", "Single choice"],
  ["STATEMENT_BASED", "Statement-based"],
  ["ASSERTION_REASON", "Assertion–reason"],
  ["MATCH_THE_FOLLOWING", "Match the following"],
];
const formatLabel: Record<QuestionFormatName, string> = {
  ...(Object.fromEntries(FORMATS) as Record<QuestionFormatName, string>),
  FIGURE_BASED: "Figure-based",
};

const statusTone = {
  PENDING: "neutral",
  PROCESSING: "accent",
  DONE: "good",
  FAILED: "bad",
} as const;
const PAGE = 25;

type Tab = "sources" | "questions" | "coverage";
interface Filters {
  examPaperId: string;
  format: string;
  language: string;
  q: string;
  unclassified: boolean;
  excluded: boolean;
}
const NO_FILTERS: Filters = {
  examPaperId: "",
  format: "",
  language: "",
  q: "",
  unclassified: false,
  excluded: false,
};

export default function ReferencesPage() {
  const [tab, setTab] = useState<Tab>("sources");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [adding, setAdding] = useState(false);
  const collections = useCollections();
  const coverage = useQuery({
    queryKey: ["reference-coverage"],
    queryFn: () => api<ReferenceCoverageRow[]>("/reference-coverage"),
  });
  const sources = collections.data ?? [];
  const cover = coverage.data ?? [];
  const inUse = cover.reduce((n, r) => n + r.total, 0);
  const assamese = cover.reduce((n, r) => n + r.assamese, 0);
  const waiting = sources.filter((c) => c.status === "PENDING" || c.status === "PROCESSING").length;
  const failed = sources.filter((c) => c.status === "FAILED").length;

  return (
    <>
      <PageHeader
        title="Reference library"
        description="Real questions from past papers, teachers, coaching material and practice sites. They are never shown to students: they show the question writer how each exam really asks, in Assamese as examiners write it. The engine reads new sources every 30 minutes."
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
            label: "Sources",
            value: sources.length,
            hint: `${sources.filter((c) => c.status === "DONE").length} read`,
          },
          {
            label: "Waiting",
            value: waiting,
            hint: "the engine reads them next",
            tone: waiting ? "warn" : undefined,
          },
          {
            label: "Failed",
            value: failed,
            hint: "open one to retry",
            tone: failed ? "bad" : undefined,
          },
          { label: "Questions in use", value: inUse, hint: "style examples for the writer" },
          {
            label: "With Assamese",
            value: assamese,
            hint: inUse ? `${Math.round((assamese / inUse) * 100)}% of them` : "none yet",
            tone: "good",
          },
        ]}
      />
      <Tabs<Tab>
        label="Reference library"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "sources", label: "Sources", count: sources.length },
          { id: "coverage", label: "Coverage", count: cover.length },
          { id: "questions", label: "Questions", count: inUse },
        ]}
      />
      {tab === "sources" ? <Sources onAdd={() => setAdding(true)} /> : null}
      {tab === "questions" ? <Questions filters={filters} setFilters={setFilters} /> : null}
      {tab === "coverage" ? (
        <Coverage
          onOpen={(row) => {
            setFilters({
              ...NO_FILTERS,
              examPaperId: row.examPaperId ?? "",
              format: row.format,
            });
            setTab("questions");
          }}
        />
      ) : null}
      {adding ? <AddSourceModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

// ---- Sources -----------------------------------------------------------------------------------

function useCollections() {
  return useQuery({
    queryKey: ["reference-collections"],
    queryFn: () => api<ReferenceCollection[]>("/reference-collections"),
    refetchInterval: (query) =>
      query.state.data?.some((c) => c.status === "PENDING" || c.status === "PROCESSING")
        ? 30_000
        : false,
  });
}

const sourcePaper = (c: ReferenceCollection) =>
  c.examPaper ? paperLabel(c.examPaper.exam, c.examPaper) : "Not for one paper";

const srcCol = columnHelper<ReferenceCollection>();

function Sources({ onAdd }: { onAdd: () => void }) {
  const queryClient = useQueryClient();
  const collections = useCollections();
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => collections.data ?? [], [collections.data]);
  const selected = rows.find((c) => c.id === openId) ?? null;
  const retry = useMutation({
    mutationFn: (id: string) => api(`/reference-collections/${id}/retry`, { method: "POST" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reference-collections"] });
      void queryClient.invalidateQueries({ queryKey: ["reference-coverage"] });
    },
  });

  const columns = useMemo<DataTableColumn<ReferenceCollection>[]>(
    () => [
      srcCol.accessor("name", {
        header: "Source",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-48">
            <p className="font-semibold">{row.original.name}</p>
            <p className="text-xs text-text-muted">
              {row.original.url ? "link" : "pasted text"}
              {row.original.answerKeyUrl ? " · with answer key" : ""}
            </p>
          </div>
        ),
      }),
      srcCol.accessor((c) => kindLabel[c.kind], {
        id: "kind",
        header: "From",
        meta: { filter: "select" },
      }),
      srcCol.accessor((c) => rightsLabel[c.rights], {
        id: "rights",
        header: "Rights",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Badge tone={rightsTone[row.original.rights]}>{rightsLabel[row.original.rights]}</Badge>
        ),
      }),
      srcCol.accessor(sourcePaper, { id: "paper", header: "Paper", meta: { filter: "select" } }),
      srcCol.accessor((c) => (c.year ? String(c.year) : "—"), {
        id: "year",
        header: "Year",
        meta: { filter: "select" },
      }),
      srcCol.accessor((c) => c.status.toLowerCase(), {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Badge tone={statusTone[row.original.status]}>{row.original.status.toLowerCase()}</Badge>
        ),
      }),
      srcCol.accessor((c) => c.questionsAdded ?? 0, {
        id: "added",
        header: "Questions",
        meta: { align: "end" },
        cell: ({ row }) =>
          row.original.questionsFound === null
            ? "—"
            : `${row.original.questionsAdded ?? 0} of ${row.original.questionsFound}`,
      }),
      srcCol.accessor("createdAt", {
        header: "Added",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <DataTable
        tableId="reference-sources"
        columns={columns}
        data={rows}
        getRowId={(c) => c.id}
        onRowClick={(c) => setOpenId(c.id)}
        rowLabel={(c) => c.name}
        initialSorting={[{ id: "createdAt", desc: true }]}
        searchPlaceholder="Search sources"
        isLoading={collections.isLoading}
        error={collections.error}
        onRetry={() => void collections.refetch()}
        exportName="reference-sources"
        empty={{
          title: "The library is empty",
          description: (
            <>
              Start with official papers printed in both languages: they show exactly how examiners
              phrase the same question in English and Assamese. Then add teachers&apos; sets.{" "}
              <button type="button" className="text-accent hover:underline" onClick={onAdd}>
                Add a source
              </button>
            </>
          ),
        }}
      />
      {selected ? (
        <Modal
          title={selected.name}
          subtitle={`${kindLabel[selected.kind]} · ${sourcePaper(selected)}${selected.year ? ` · ${selected.year}` : ""}`}
          badges={
            <>
              <Badge tone={statusTone[selected.status]}>{selected.status.toLowerCase()}</Badge>
              <Badge tone={rightsTone[selected.rights]}>{rightsLabel[selected.rights]}</Badge>
            </>
          }
          onClose={() => setOpenId(null)}
          footer={
            <>
              <ErrorNote error={retry.error} />
              {selected.status === "FAILED" ? (
                <Button onClick={() => retry.mutate(selected.id)} disabled={retry.isPending}>
                  <RotateCcw size={15} aria-hidden />
                  Retry
                </Button>
              ) : null}
            </>
          }
        >
          {selected.error ? (
            <p className="mb-4 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
              {selected.error}
            </p>
          ) : null}
          <Section title="Reading">
            <Details
              items={[
                { label: "Questions found", value: selected.questionsFound ?? "—" },
                { label: "Added to the library", value: selected.questionsAdded ?? "—" },
                { label: "Added", value: <When value={selected.createdAt} /> },
                { label: "Finished", value: <When value={selected.finishedAt} /> },
              ]}
            />
            {selected.questionsFound ? (
              <div className="mt-3">
                <Progress value={selected.questionsAdded ?? 0} max={selected.questionsFound} />
              </div>
            ) : null}
          </Section>
          <Section title="Rights">
            <p className="text-sm">{RIGHTS.find(([v]) => v === selected.rights)?.[2]}</p>
            {selected.notes ? (
              <p className="mt-2 rounded-lg bg-surface-muted px-3 py-2 text-sm">{selected.notes}</p>
            ) : null}
          </Section>
          <Section title="Files">
            <ul className="space-y-1.5 text-sm">
              <li>
                {selected.url ? (
                  <a
                    href={selected.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 break-all text-accent"
                  >
                    Source <ExternalLink size={13} aria-hidden />
                  </a>
                ) : (
                  <span className="text-text-muted">Pasted text</span>
                )}
              </li>
              {selected.answerKeyUrl ? (
                <li>
                  <a
                    href={selected.answerKeyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 break-all text-accent"
                  >
                    Answer key <ExternalLink size={13} aria-hidden />
                  </a>
                </li>
              ) : null}
            </ul>
          </Section>
        </Modal>
      ) : null}
    </>
  );
}

function AddSourceModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"url" | "text">("url");
  const [kind, setKind] = useState<ReferenceSourceKind>("OFFICIAL_PAPER");
  const [rights, setRights] = useState<ReferenceRights>("OFFICIAL");
  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/reference-collections", { method: "POST", body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reference-collections"] });
      void queryClient.invalidateQueries({ queryKey: ["reference-coverage"] });
    },
  });

  function chooseKind(value: ReferenceSourceKind) {
    setKind(value);
    // Sensible rights for each kind; staff can still change them (except to Official).
    setRights(
      value === "OFFICIAL_PAPER" ? "OFFICIAL" : value === "TEACHER" ? "OWNED" : "STYLE_ONLY",
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    const year = text("year");
    add.mutate(
      {
        name: text("name"),
        kind,
        rights,
        examPaperId: text("examPaperId"),
        year: year ? Number(year) : null,
        url: mode === "url" ? text("url") : null,
        text: mode === "text" ? text("text") : null,
        answerKeyUrl: text("answerKeyUrl"),
        notes: text("notes"),
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Modal
      title="Add a reference source"
      subtitle="A paper, a teacher's set or practice material. The engine transcribes each question as written and classifies it."
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={add.error} />
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-reference" variant="primary" disabled={add.isPending}>
            Add to library
          </Button>
        </>
      }
    >
      <form id="add-reference" onSubmit={submit} className="grid gap-3 lg:grid-cols-2">
        <label className="lg:col-span-2">
          <Label>Name</Label>
          <Input
            name="name"
            required
            minLength={2}
            placeholder="e.g. ADRE Grade III 2023, HS paper"
          />
        </label>
        <label>
          <Label>Where it comes from</Label>
          <Select
            value={kind}
            onChange={(event) => chooseKind(event.target.value as ReferenceSourceKind)}
          >
            {KINDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label hint={RIGHTS.find(([value]) => value === rights)?.[2]}>
            What we may do with it
          </Label>
          <Select
            value={rights}
            onChange={(event) => setRights(event.target.value as ReferenceRights)}
          >
            {RIGHTS.filter(([value]) => value !== "OFFICIAL" || kind === "OFFICIAL_PAPER").map(
              ([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ),
            )}
          </Select>
        </label>
        <PaperPicker name="examPaperId" required={false} emptyLabel="Not for one paper" />
        <label>
          <Label hint="optional">Year</Label>
          <Input name="year" type="number" min={1990} max={new Date().getFullYear()} />
        </label>

        <div className="lg:col-span-2">
          <div className="mb-2 flex gap-1" role="radiogroup" aria-label="Source">
            {(
              [
                ["url", "Link (PDF or web page)"],
                ["text", "Paste the questions"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                role="radio"
                aria-checked={mode === value}
                variant={mode === value ? "primary" : "secondary"}
                onClick={() => setMode(value)}
                className="h-8"
              >
                {label}
              </Button>
            ))}
          </div>
          {mode === "url" ? (
            <label>
              <Label>Link</Label>
              <Input name="url" type="url" required placeholder="https://…/paper.pdf" />
            </label>
          ) : (
            <label>
              <Label hint="Assamese, English or both, exactly as written; up to about 150 pages">
                Questions
              </Label>
              <Textarea
                name="text"
                required
                minLength={20}
                rows={8}
                lang="as"
                className="font-assamese"
                placeholder={"1. তলৰ কোনটো শুদ্ধ?\n(ক) … (খ) … (গ) … (ঘ) …"}
              />
            </label>
          )}
        </div>
        <label>
          <Label hint="optional">Answer key or solutions link</Label>
          <Input name="answerKeyUrl" type="url" placeholder="https://…/answer-key.pdf" />
        </label>
        <label>
          <Label hint={rights === "LICENSED" ? "required: the licence terms" : "optional"}>
            Notes: attribution, licence, who wrote it
          </Label>
          <Input name="notes" maxLength={2000} required={rights === "LICENSED"} />
        </label>
        {rights === "STYLE_ONLY" ? (
          <p className="text-sm text-text-muted lg:col-span-2">
            Style-only questions guide the writer&apos;s style; near-copies of them are never made.
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

// ---- Questions ---------------------------------------------------------------------------------

function Questions({
  filters,
  setFilters,
}: {
  filters: Filters;
  setFilters: (filters: Filters) => void;
}) {
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const set = (patch: Partial<Filters>) => {
    setOffset(0);
    setFilters({ ...filters, ...patch });
  };
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
  if (filters.examPaperId) params.set("examPaperId", filters.examPaperId);
  if (filters.format) params.set("format", filters.format);
  if (filters.language) params.set("language", filters.language);
  if (filters.q.trim().length >= 2) params.set("q", filters.q.trim());
  if (filters.unclassified) params.set("unclassified", "true");
  if (filters.excluded) params.set("excluded", "true");
  const questions = useQuery({
    queryKey: ["reference-questions", params.toString()],
    queryFn: () =>
      api<{ items: ReferenceQuestion[]; total: number }>(`/reference-questions?${params}`),
    placeholderData: keepPreviousData,
  });
  const toggle = useMutation({
    mutationFn: ({ id, isExcluded }: { id: string; isExcluded: boolean }) =>
      api(`/reference-questions/${id}`, { method: "PATCH", body: { isExcluded } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["reference-questions"] });
      void queryClient.invalidateQueries({ queryKey: ["reference-coverage"] });
    },
  });
  const total = questions.data?.total ?? 0;

  return (
    <>
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <PaperPicker
          value={filters.examPaperId}
          onChange={(id) => set({ examPaperId: id })}
          required={false}
          emptyLabel="All papers"
        />
        <label>
          <Label>Format</Label>
          <Select value={filters.format} onChange={(event) => set({ format: event.target.value })}>
            <option value="">All formats</option>
            {FORMATS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label>Language</Label>
          <Select
            value={filters.language}
            onChange={(event) => set({ language: event.target.value })}
          >
            <option value="">Any</option>
            <option value="AS">Has Assamese</option>
            <option value="EN">Has English</option>
            <option value="BOTH">Both languages</option>
          </Select>
        </label>
        <label>
          <Label>Search</Label>
          <Input
            type="search"
            value={filters.q}
            onChange={(event) => set({ q: event.target.value })}
            placeholder="Words or a pattern"
          />
        </label>
        <div className="flex flex-wrap gap-4 text-sm sm:col-span-2 lg:col-span-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={filters.unclassified}
              onChange={(event) => set({ unclassified: event.target.checked })}
            />
            No topic yet
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={filters.excluded}
              onChange={(event) => set({ excluded: event.target.checked })}
            />
            Show left-out questions
          </label>
        </div>
      </Card>

      <ErrorNote error={questions.error ?? toggle.error} />
      {questions.data && total === 0 ? (
        <EmptyState title="No questions match">
          Questions appear here once the engine has read a source on the Sources tab.
        </EmptyState>
      ) : null}
      <div className="grid gap-3">
        {questions.data?.items.map((question) => (
          <ReferenceCard
            key={question.id}
            question={question}
            busy={toggle.isPending}
            onToggle={() => toggle.mutate({ id: question.id, isExcluded: !question.isExcluded })}
          />
        ))}
      </div>
      {total > PAGE ? (
        <div className="mt-4 flex items-center justify-between text-sm text-text-muted">
          <span className="tabular-nums">
            {offset + 1}–{Math.min(offset + PAGE, total)} of {total}
          </span>
          <div className="flex gap-2">
            <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
              Previous
            </Button>
            <Button disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

const LETTERS_EN = ["A", "B", "C", "D", "E", "F"];
const LETTERS_AS = ["ক", "খ", "গ", "ঘ", "ঙ", "চ"];

function Version({
  stem,
  options,
  correct,
  lang,
}: {
  stem: string;
  options: string[];
  correct: number | null;
  lang: "as" | "en";
}) {
  const letters = lang === "as" ? LETTERS_AS : LETTERS_EN;
  return (
    <div lang={lang} className={cx("min-w-0", lang === "as" && "font-assamese")}>
      <p className="whitespace-pre-line">{stem}</p>
      <ol className="mt-2 grid gap-1 text-sm">
        {options.map((option, index) => (
          <li
            key={index}
            className={cx(
              "rounded-md px-2 py-1",
              correct === index ? "bg-correct-surface text-correct" : "bg-surface-muted",
            )}
          >
            <span className="mr-1.5 font-semibold">({letters[index] ?? index + 1})</span>
            {option}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReferenceCard({
  question,
  busy,
  onToggle,
}: {
  question: ReferenceQuestion;
  busy: boolean;
  onToggle: () => void;
}) {
  const both = Boolean(question.stemEn && question.stemAs);
  return (
    <Card className={cx("p-4", question.isExcluded && "opacity-60")}>
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
        <Badge tone="accent">{formatLabel[question.format]}</Badge>
        {question.topic ? (
          <Badge>{question.topic.nameEn}</Badge>
        ) : (
          <Badge tone="warn">no topic</Badge>
        )}
        {question.difficulty ? <Badge>{question.difficulty.toLowerCase()}</Badge> : null}
        {question.pattern ? <span className="text-text-muted">“{question.pattern}”</span> : null}
        <span className="ml-auto flex items-center gap-1.5 text-text-muted">
          <Badge tone={rightsTone[question.collection.rights]}>
            {rightsLabel[question.collection.rights]}
          </Badge>
          {question.collection.name}
          {question.number ? ` · Q${question.number}` : ""}
        </span>
      </div>
      <div className={cx("grid gap-4", both && "md:grid-cols-2")}>
        {question.stemEn && question.optionsEn ? (
          <Version
            stem={question.stemEn}
            options={question.optionsEn}
            correct={question.correctOption}
            lang="en"
          />
        ) : null}
        {question.stemAs && question.optionsAs ? (
          <Version
            stem={question.stemAs}
            options={question.optionsAs}
            correct={question.correctOption}
            lang="as"
          />
        ) : null}
      </div>
      <div className="mt-3 flex justify-end">
        <Button
          variant={question.isExcluded ? "secondary" : "ghost"}
          onClick={onToggle}
          disabled={busy}
          className="h-8"
        >
          {question.isExcluded ? "Use again" : "Leave out"}
        </Button>
      </div>
    </Card>
  );
}

// ---- Coverage ----------------------------------------------------------------------------------

const covCol = columnHelper<ReferenceCoverageRow>();

function Coverage({ onOpen }: { onOpen: (row: ReferenceCoverageRow) => void }) {
  const coverage = useQuery({
    queryKey: ["reference-coverage"],
    queryFn: () => api<ReferenceCoverageRow[]>("/reference-coverage"),
  });
  const rows = useMemo(() => coverage.data ?? [], [coverage.data]);
  const columns = useMemo<DataTableColumn<ReferenceCoverageRow>[]>(
    () => [
      covCol.accessor((r) => r.paper ?? "Any paper", {
        id: "paper",
        header: "Paper",
        meta: { filter: "select", alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      covCol.accessor((r) => r.subject ?? "—", {
        id: "subject",
        header: "Subject",
        meta: { filter: "select" },
      }),
      covCol.accessor((r) => formatLabel[r.format], {
        id: "format",
        header: "Format",
        meta: { filter: "select" },
      }),
      covCol.accessor("total", {
        header: "Questions",
        meta: { align: "end" },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      covCol.accessor("assamese", {
        header: "Assamese",
        meta: { align: "end" },
        cell: ({ getValue }) => (
          <span className={cx(getValue() === 0 && "font-semibold text-wrong")}>{getValue()}</span>
        ),
      }),
      covCol.accessor("english", { header: "English", meta: { align: "end" } }),
      covCol.accessor("unclassified", {
        header: "No topic",
        meta: { align: "end" },
        cell: ({ getValue }) => <span className="text-text-muted">{getValue() || "—"}</span>,
      }),
      covCol.accessor((r) => Math.min(r.total / 30, 1), {
        id: "enough",
        header: "Enough examples",
        meta: { csv: (v) => Math.round(Number(v) * 100) },
        cell: ({ row }) => <Progress value={row.original.total} max={30} />,
      }),
    ],
    [],
  );
  return (
    <>
      <p className="mb-3 text-sm text-text-muted">
        A few dozen good examples per paper, subject and format is plenty for style (the bar fills
        at 30); gaps matter more than totals, and a row with no Assamese is the biggest gap. Open a
        row to see its questions.
      </p>
      <DataTable
        tableId="reference-coverage"
        columns={columns}
        data={rows}
        getRowId={(r) => `${r.examPaperId}-${r.subject}-${r.format}`}
        onRowClick={onOpen}
        rowLabel={(r) => `${r.paper ?? "Any paper"} ${r.subject ?? ""} ${formatLabel[r.format]}`}
        initialSorting={[{ id: "total", desc: false }]}
        searchPlaceholder="Search coverage"
        isLoading={coverage.isLoading}
        error={coverage.error}
        onRetry={() => void coverage.refetch()}
        exportName="reference-coverage"
        empty={{
          title: "Nothing to count yet",
          description:
            "Coverage shows how many real examples the library holds for each paper, subject and format, so you can see where to add more.",
        }}
      />
    </>
  );
}
