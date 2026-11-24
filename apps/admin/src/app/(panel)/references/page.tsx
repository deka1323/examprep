"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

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

  const TABS: Array<[Tab, string]> = [
    ["sources", "Sources"],
    ["questions", "Questions"],
    ["coverage", "Coverage"],
  ];
  return (
    <>
      <PageHeader
        title="Reference library"
        description="Real questions from past papers, teachers, coaching material and practice sites. They are never shown to students: they show the question writer how each exam really asks, in Assamese as examiners write it. The engine reads new sources every 30 minutes, transcribing each question as written and classifying it."
      />
      <div className="mb-4 flex gap-1 border-b border-border" role="tablist">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={cx(
              "-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
              tab === value
                ? "border-accent text-text"
                : "border-transparent text-text-muted hover:text-text",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "sources" ? <Sources /> : null}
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
    </>
  );
}

// ---- Sources -----------------------------------------------------------------------------------

function Sources() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"url" | "text">("url");
  const [kind, setKind] = useState<ReferenceSourceKind>("OFFICIAL_PAPER");
  const [rights, setRights] = useState<ReferenceRights>("OFFICIAL");
  const collections = useQuery({
    queryKey: ["reference-collections"],
    queryFn: () => api<ReferenceCollection[]>("/reference-collections"),
    refetchInterval: (query) =>
      query.state.data?.some((c) => c.status === "PENDING" || c.status === "PROCESSING")
        ? 30_000
        : false,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["reference-collections"] });
    void queryClient.invalidateQueries({ queryKey: ["reference-coverage"] });
  };
  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/reference-collections", { method: "POST", body }),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api(`/reference-collections/${id}/retry`, { method: "POST" }),
    onSuccess: refresh,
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
      { onSuccess: () => formElement.reset() },
    );
  }

  return (
    <>
      <Card className="mb-6 p-4">
        <form onSubmit={submit} className="grid gap-3 lg:grid-cols-2">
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
          <div className="flex items-center gap-3 lg:col-span-2">
            <Button type="submit" variant="primary" disabled={add.isPending}>
              Add to library
            </Button>
            {rights === "STYLE_ONLY" ? (
              <span className="text-sm text-text-muted">
                Style-only questions guide the writer&apos;s style; near-copies of them are never
                made.
              </span>
            ) : null}
          </div>
        </form>
        <ErrorNote error={add.error} />
      </Card>

      <ErrorNote error={collections.error ?? retry.error} />
      {collections.data?.length === 0 ? (
        <EmptyState title="The library is empty">
          Start with official papers printed in both languages: they show exactly how examiners
          phrase the same question in English and Assamese. Then add teachers&apos; sets.
        </EmptyState>
      ) : null}
      {collections.data?.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2.5">Source</th>
                <th className="px-4 py-2.5">Paper</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Found / added</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {collections.data.map((item) => (
                <tr key={item.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{item.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                      {kindLabel[item.kind]}
                      <Badge tone={rightsTone[item.rights]}>{rightsLabel[item.rights]}</Badge>
                      {item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          link
                        </a>
                      ) : (
                        "pasted text"
                      )}
                      {item.answerKeyUrl ? (
                        <a
                          href={item.answerKeyUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          answer key
                        </a>
                      ) : null}
                    </span>
                    {item.notes ? (
                      <span className="mt-1 block text-xs text-text-muted">{item.notes}</span>
                    ) : null}
                    {item.error ? (
                      <span className="mt-1 block text-xs text-wrong">{item.error}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5">
                    {item.examPaper ? paperLabel(item.examPaper.exam, item.examPaper) : "—"}
                    {item.year ? (
                      <span className="block text-xs text-text-muted">{item.year}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={statusTone[item.status]}>{item.status.toLowerCase()}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {item.questionsFound ?? "—"} / {item.questionsAdded ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {item.status === "FAILED" ? (
                      <Button
                        onClick={() => retry.mutate(item.id)}
                        disabled={retry.isPending}
                        className="h-8"
                      >
                        Retry
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </>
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

function Coverage({ onOpen }: { onOpen: (row: ReferenceCoverageRow) => void }) {
  const coverage = useQuery({
    queryKey: ["reference-coverage"],
    queryFn: () => api<ReferenceCoverageRow[]>("/reference-coverage"),
  });
  const rows = coverage.data ?? [];
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const assamese = rows.reduce((sum, row) => sum + row.assamese, 0);
  return (
    <>
      <ErrorNote error={coverage.error} />
      {coverage.data && rows.length === 0 ? (
        <EmptyState title="Nothing to count yet">
          Coverage shows how many real examples the library holds for each paper, subject and
          format, so you can see where to add more.
        </EmptyState>
      ) : null}
      {rows.length ? (
        <>
          <p className="mb-3 text-sm text-text-muted">
            <span className="font-semibold text-text tabular-nums">{total}</span> questions in use,{" "}
            <span className="font-semibold text-text tabular-nums">{assamese}</span> of them with
            Assamese. A few dozen good examples per paper, subject and format is plenty for style;
            gaps matter more than totals. Choose a row to see its questions.
          </p>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
                <tr>
                  <th className="px-4 py-2.5">Paper</th>
                  <th className="px-4 py-2.5">Subject</th>
                  <th className="px-4 py-2.5">Format</th>
                  <th className="px-4 py-2.5 text-right">Questions</th>
                  <th className="px-4 py-2.5 text-right">Assamese</th>
                  <th className="px-4 py-2.5 text-right">English</th>
                  <th className="px-4 py-2.5 text-right">No topic</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={`${row.examPaperId}-${row.subject}-${row.format}`}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-muted"
                    onClick={() => onOpen(row)}
                  >
                    <td className="px-4 py-2.5">{row.paper ?? "Any paper"}</td>
                    <td className="px-4 py-2.5">{row.subject ?? "—"}</td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        className="text-left hover:underline"
                        onClick={() => onOpen(row)}
                      >
                        {formatLabel[row.format]}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {row.total}
                    </td>
                    <td
                      className={cx(
                        "px-4 py-2.5 text-right tabular-nums",
                        row.assamese === 0 && "text-wrong",
                      )}
                    >
                      {row.assamese}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{row.english}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-text-muted">
                      {row.unclassified || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : null}
    </>
  );
}
