"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, StatStrip, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { PaperPicker, usePaper } from "@/components/paper-picker";
import {
  Badge,
  Button,
  EmptyState,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type {
  Blueprint,
  BlueprintConfig,
  Level,
  Shortfall,
  TestDetail,
  TestRow,
  TestSeries,
  TestStatus,
} from "@/lib/types";

const LEVELS: Level[] = ["EASY", "MEDIUM", "HARD"];
const statusTone: Record<TestStatus, "warn" | "accent" | "good" | "neutral"> = {
  DRAFT: "warn",
  SCHEDULED: "accent",
  LIVE: "good",
  CLOSED: "neutral",
  RESULTS_PUBLISHED: "neutral",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

/** ISO time → the value a datetime-local input shows (in the browser's time zone). */
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const fromLocalInput = (value: FormDataEntryValue | null) =>
  value ? new Date(String(value)).toISOString() : null;

type Tab = "tests" | "blueprints" | "series";
const STATUS_LABEL: Record<TestStatus, string> = {
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  LIVE: "Live",
  CLOSED: "Closed",
  RESULTS_PUBLISHED: "Results out",
};
const kindLabel = (kind: string) => kind.replace("_", " ").toLowerCase();
const sumQuestions = (b: Blueprint) => b.config.sections.reduce((n, s) => n + s.questionCount, 0);
const sumMarks = (b: Blueprint) =>
  b.config.sections.reduce((n, s) => n + s.questionCount * s.marksPerQuestion, 0);

export default function TestsPage() {
  const [paperId, setPaperId] = usePaper();
  const [tab, setTab] = useState<Tab>("tests");
  const [openTest, setOpenTest] = useState("");
  const blueprints = useQuery({
    queryKey: ["blueprints", paperId],
    queryFn: () => api<Blueprint[]>(`/papers/${paperId}/blueprints`),
    enabled: Boolean(paperId),
  });
  const tests = useQuery({
    queryKey: ["tests", paperId],
    queryFn: () => api<TestRow[]>(`/papers/${paperId}/tests`),
    enabled: Boolean(paperId),
  });
  const series = useQuery({
    queryKey: ["series", paperId],
    queryFn: () => api<TestSeries[]>(`/papers/${paperId}/test-series`),
    enabled: Boolean(paperId),
  });
  const t = tests.data ?? [];
  const count = (...statuses: TestStatus[]) => t.filter((x) => statuses.includes(x.status)).length;

  return (
    <>
      <PageHeader
        title="Mock tests"
        description="Blueprints follow the paper’s published syllabus. Assembly picks published questions to the blueprint’s difficulty mix, weighted by topic, and avoids questions used in this paper’s recent tests."
      />
      <div className="mb-5 max-w-xl">
        <PaperPicker
          value={paperId}
          onChange={(id) => {
            setPaperId(id);
            setOpenTest("");
          }}
        />
      </div>
      {paperId ? (
        <>
          <StatStrip
            items={[
              {
                label: "Drafts",
                value: count("DRAFT"),
                hint: "schedule to open them",
                tone: count("DRAFT") ? "warn" : undefined,
                onClick: () => setTab("tests"),
              },
              {
                label: "Scheduled or live",
                value: count("SCHEDULED", "LIVE"),
                hint: "students can see these",
                tone: "good",
                onClick: () => setTab("tests"),
              },
              {
                label: "Closed",
                value: count("CLOSED", "RESULTS_PUBLISHED"),
                hint: "finished tests",
                onClick: () => setTab("tests"),
              },
              {
                label: "Blueprints",
                value: blueprints.data?.length ?? 0,
                hint: "recipes for new tests",
                tone: blueprints.data?.length === 0 ? "bad" : undefined,
                onClick: () => setTab("blueprints"),
              },
              {
                label: "Series",
                value: series.data?.length ?? 0,
                hint: "groups of tests",
                onClick: () => setTab("series"),
              },
            ]}
          />
          <Tabs<Tab>
            label="Mock tests"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "tests", label: "Tests", count: t.length },
              { id: "blueprints", label: "Blueprints", count: blueprints.data?.length ?? 0 },
              { id: "series", label: "Series", count: series.data?.length ?? 0 },
            ]}
          />
          {tab === "tests" ? (
            <Tests query={tests} onOpen={setOpenTest} onNoBlueprint={() => setTab("blueprints")} />
          ) : null}
          {tab === "blueprints" ? (
            <Blueprints
              paperId={paperId}
              query={blueprints}
              onAssembled={(id) => {
                setTab("tests");
                setOpenTest(id);
              }}
            />
          ) : null}
          {tab === "series" ? <Series paperId={paperId} query={series} /> : null}
          {openTest ? (
            <TestPanel
              key={openTest}
              id={openTest}
              paperId={paperId}
              onClose={() => setOpenTest("")}
            />
          ) : null}
        </>
      ) : (
        <EmptyState title="Choose a paper">
          Blueprints, tests and series are kept per paper.
        </EmptyState>
      )}
    </>
  );
}

// ---- Blueprints ---------------------------------------------------------------------------------

const bpCol = columnHelper<Blueprint>();

function Blueprints({
  paperId,
  query,
  onAssembled,
}: {
  paperId: string;
  query: ReturnType<typeof useQuery<Blueprint[]>>;
  onAssembled: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<BlueprintConfig | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const selected = rows.find((b) => b.id === openId) ?? null;
  const suggest = useMutation({
    mutationFn: () => api<BlueprintConfig>(`/papers/${paperId}/blueprint-suggestion`),
    onSuccess: setDraft,
  });
  const save = useMutation({
    mutationFn: (body: { name: string; config: BlueprintConfig }) =>
      api("/blueprints", { method: "POST", body: { examPaperId: paperId, ...body } }),
    onSuccess: async () => {
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: ["blueprints", paperId] });
    },
  });

  const columns = useMemo<DataTableColumn<Blueprint>[]>(
    () => [
      bpCol.accessor("name", {
        header: "Blueprint",
        meta: { alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      bpCol.accessor(sumQuestions, {
        id: "questions",
        header: "Questions",
        meta: { align: "end" },
      }),
      bpCol.accessor(sumMarks, { id: "marks", header: "Marks", meta: { align: "end" } }),
      bpCol.accessor((b) => b.config.durationMinutes, {
        id: "duration",
        header: "Minutes",
        meta: { align: "end" },
      }),
      bpCol.accessor(
        (b) =>
          `${b.config.difficultyMix.EASY}/${b.config.difficultyMix.MEDIUM}/${b.config.difficultyMix.HARD}`,
        { id: "mix", header: "Easy/medium/hard %" },
      ),
      bpCol.accessor((b) => (b.syllabus.status === "PUBLISHED" ? "Current" : "Older"), {
        id: "syllabus",
        header: "Syllabus",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Badge tone={row.original.syllabus.status === "PUBLISHED" ? "good" : "warn"}>
            v{row.original.syllabus.version}
            {row.original.syllabus.status === "PUBLISHED" ? "" : " · not current"}
          </Badge>
        ),
      }),
      bpCol.accessor((b) => b._count.tests, {
        id: "tests",
        header: "Tests made",
        meta: { align: "end" },
      }),
      bpCol.accessor("createdAt", {
        header: "Created",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <ErrorNote error={suggest.error} />
      <DataTable
        tableId="blueprints"
        columns={columns}
        data={rows}
        getRowId={(b) => b.id}
        onRowClick={(b) => setOpenId(b.id)}
        rowLabel={(b) => b.name}
        searchPlaceholder="Search blueprints"
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        actions={
          <Button variant="primary" onClick={() => suggest.mutate()} disabled={suggest.isPending}>
            <Plus size={16} aria-hidden />
            New blueprint
          </Button>
        }
        empty={{
          title: "No blueprints yet",
          description:
            "A blueprint says how a mock is built: sections, marks and the difficulty mix. New ones start from the published syllabus.",
        }}
      />
      {draft ? (
        <Modal
          size="xl"
          title="New blueprint"
          subtitle="Started from the published syllabus: adjust the sections, marks and mix."
          onClose={() => setDraft(null)}
        >
          <BlueprintForm
            initial={draft}
            pending={save.isPending}
            error={save.error}
            onCancel={() => setDraft(null)}
            onSave={(body) => save.mutate(body)}
          />
        </Modal>
      ) : null}
      {selected ? (
        <Modal
          size="xl"
          title={selected.name}
          subtitle={`${plural(sumQuestions(selected), "question")} · ${plural(sumMarks(selected), "mark")} · ${selected.config.durationMinutes} min`}
          badges={
            <Badge tone={selected.syllabus.status === "PUBLISHED" ? "good" : "warn"}>
              syllabus v{selected.syllabus.version}
            </Badge>
          }
          onClose={() => setOpenId(null)}
        >
          <Details
            columns={4}
            items={[
              { label: "Easy", value: `${selected.config.difficultyMix.EASY}%` },
              { label: "Medium", value: `${selected.config.difficultyMix.MEDIUM}%` },
              { label: "Hard", value: `${selected.config.difficultyMix.HARD}%` },
              {
                label: "Don't reuse from the last",
                value: `${selected.config.avoidRecentDays} days`,
              },
            ]}
          />
          <table className="mt-4 w-full text-sm">
            <thead className="text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="py-1.5 pr-3">Section</th>
                <th className="py-1.5 pr-3 text-right">Questions</th>
                <th className="py-1.5 pr-3 text-right">Marks each</th>
                <th className="py-1.5 text-right">Negative</th>
              </tr>
            </thead>
            <tbody>
              {selected.config.sections.map((section) => (
                <tr key={section.subjectId} className="border-t border-border">
                  <td className="py-1.5 pr-3">{section.titleEn}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{section.questionCount}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {section.marksPerQuestion}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {section.negativeMark ? `−${section.negativeMark}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 className="mt-6 font-semibold">Assemble a test</h3>
          <Assemble
            blueprint={selected}
            paperId={paperId}
            onDone={(testId) => {
              setOpenId(null);
              onAssembled(testId);
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}

function BlueprintForm({
  initial,
  pending,
  error,
  onCancel,
  onSave,
}: {
  initial: BlueprintConfig;
  pending: boolean;
  error: unknown;
  onCancel: () => void;
  onSave: (body: { name: string; config: BlueprintConfig }) => void;
}) {
  const [config, setConfig] = useState(initial);
  const [name, setName] = useState("Full mock");
  const mixTotal = LEVELS.reduce((sum, level) => sum + config.difficultyMix[level], 0);
  const setSection = (index: number, patch: Partial<BlueprintConfig["sections"][number]>) =>
    setConfig({
      ...config,
      sections: config.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
        <label>
          <Label>Name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <Label hint="minutes">Duration</Label>
          <Input
            type="number"
            min={5}
            value={config.durationMinutes}
            onChange={(e) => setConfig({ ...config, durationMinutes: Number(e.target.value) })}
          />
        </label>
        <label>
          <Label hint="days">Don’t reuse questions from tests in the last</Label>
          <Input
            type="number"
            min={0}
            max={730}
            value={config.avoidRecentDays}
            onChange={(e) => setConfig({ ...config, avoidRecentDays: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {LEVELS.map((level) => (
          <label key={level} className="w-28">
            <Label hint="%">{level.toLowerCase()}</Label>
            <Input
              type="number"
              min={0}
              max={100}
              value={config.difficultyMix[level]}
              onChange={(e) =>
                setConfig({
                  ...config,
                  difficultyMix: { ...config.difficultyMix, [level]: Number(e.target.value) },
                })
              }
            />
          </label>
        ))}
        <span className={`pb-2 text-sm ${mixTotal === 100 ? "text-text-muted" : "text-wrong"}`}>
          {mixTotal}% {mixTotal === 100 ? "" : "(must add up to 100)"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs tracking-wide text-text-muted uppercase">
            <tr>
              <th className="py-2 pr-3">Section</th>
              <th className="py-2 pr-3">Questions</th>
              <th className="py-2 pr-3">Marks each</th>
              <th className="py-2 pr-3">Negative</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {config.sections.map((section, index) => (
              <tr key={section.subjectId}>
                <td className="py-1 pr-3">
                  <Input
                    value={section.titleEn}
                    aria-label="Section title"
                    onChange={(e) => setSection(index, { titleEn: e.target.value })}
                  />
                </td>
                <td className="py-1 pr-3">
                  <Input
                    type="number"
                    min={1}
                    className="w-24"
                    aria-label={`${section.titleEn} questions`}
                    value={section.questionCount}
                    onChange={(e) => setSection(index, { questionCount: Number(e.target.value) })}
                  />
                </td>
                <td className="py-1 pr-3">
                  <Input
                    type="number"
                    min={0.25}
                    step="0.25"
                    className="w-24"
                    aria-label={`${section.titleEn} marks each`}
                    value={section.marksPerQuestion}
                    onChange={(e) =>
                      setSection(index, { marksPerQuestion: Number(e.target.value) })
                    }
                  />
                </td>
                <td className="py-1 pr-3">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    className="w-24"
                    aria-label={`${section.titleEn} negative marks`}
                    value={section.negativeMark}
                    onChange={(e) => setSection(index, { negativeMark: Number(e.target.value) })}
                  />
                </td>
                <td className="py-1 text-right">
                  <Button
                    variant="ghost"
                    title="Leave this section out"
                    disabled={config.sections.length === 1}
                    onClick={() =>
                      setConfig({
                        ...config,
                        sections: config.sections.filter((_, i) => i !== index),
                      })
                    }
                  >
                    <X size={16} aria-hidden />
                    <span className="sr-only">Remove {section.titleEn}</span>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={pending || mixTotal !== 100 || name.trim().length < 2}
          onClick={() => onSave({ name: name.trim(), config })}
        >
          Save blueprint
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function shortfalls(error: unknown): Shortfall[] {
  if (error instanceof ApiError && error.body.error === "SHORTFALL") {
    return (error.body as { details?: Shortfall[] }).details ?? [];
  }
  return [];
}

function Assemble({
  blueprint,
  paperId,
  onDone,
}: {
  blueprint: Blueprint;
  paperId: string;
  onDone: (testId: string) => void;
}) {
  const queryClient = useQueryClient();
  const series = useQuery({
    queryKey: ["series", paperId],
    queryFn: () => api<TestSeries[]>(`/papers/${paperId}/test-series`),
  });
  const assemble = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ id: string }>(`/blueprints/${blueprint.id}/assemble`, { method: "POST", body }),
    onSuccess: async ({ id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tests", paperId] }),
        queryClient.invalidateQueries({ queryKey: ["blueprints", paperId] }),
      ]);
      onDone(id);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    assemble.mutate({
      titleEn: String(form.get("titleEn")).trim(),
      titleAs: String(form.get("titleAs")).trim() || null,
      kind: String(form.get("kind")),
      seriesId: String(form.get("seriesId")) || null,
      isFree: form.get("isFree") === "on",
    });
  }
  const missing = shortfalls(assemble.error);
  return (
    <form onSubmit={submit} className="mt-2 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="lg:col-span-2">
          <Label>Title</Label>
          <Input name="titleEn" required minLength={2} placeholder="Full mock test 1" />
        </label>
        <label className="lg:col-span-2">
          <Label hint="optional">Assamese title</Label>
          <Input name="titleAs" lang="as" className="font-assamese" placeholder="সম্পূৰ্ণ মক টেষ্ট ১" />
        </label>
        <label>
          <Label>Kind</Label>
          <Select name="kind" defaultValue="FULL_MOCK">
            <option value="FULL_MOCK">Full mock</option>
            <option value="SECTIONAL">Sectional</option>
            <option value="MINI_MOCK">Mini mock</option>
          </Select>
        </label>
        <label>
          <Label>Series</Label>
          <Select name="seriesId" defaultValue="">
            <option value="">None</option>
            {series.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.titleEn}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="isFree" />
          Free for everyone
        </label>
        <Button type="submit" variant="primary" disabled={assemble.isPending} className="self-end">
          {assemble.isPending ? "Assembling…" : "Assemble"}
        </Button>
      </div>
      {missing.length ? (
        <div className="rounded-lg bg-caution-surface p-3 text-sm">
          <p className="font-semibold text-caution">Not enough published questions yet</p>
          <ul className="mt-1 space-y-0.5">
            {missing.map((m) => (
              <li key={`${m.section}-${m.difficulty}`}>
                {m.section}, {m.difficulty.toLowerCase()}: {m.available} of {m.needed} available
              </li>
            ))}
          </ul>
          <p className="mt-2 text-text-muted">
            Raise generation targets from the Syllabus page, or lower the mix for that level.
          </p>
        </div>
      ) : (
        <ErrorNote error={assemble.error} />
      )}
    </form>
  );
}

// ---- Tests --------------------------------------------------------------------------------------

const testCol = columnHelper<TestRow>();

function Tests({
  query,
  onOpen,
  onNoBlueprint,
}: {
  query: ReturnType<typeof useQuery<TestRow[]>>;
  onOpen: (id: string) => void;
  onNoBlueprint: () => void;
}) {
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const columns = useMemo<DataTableColumn<TestRow>[]>(
    () => [
      testCol.accessor("titleEn", {
        header: "Test",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.titleEn}</p>
            {row.original.titleAs ? (
              <p lang="as" className="font-assamese text-xs text-text-muted">
                {row.original.titleAs}
              </p>
            ) : null}
          </div>
        ),
      }),
      testCol.accessor((x) => STATUS_LABEL[x.status], {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Badge tone={statusTone[row.original.status]}>
            {STATUS_LABEL[row.original.status].toLowerCase()}
          </Badge>
        ),
      }),
      testCol.accessor((x) => kindLabel(x.kind), {
        id: "kind",
        header: "Kind",
        meta: { filter: "select" },
      }),
      testCol.accessor((x) => x.series?.titleEn ?? "None", {
        id: "series",
        header: "Series",
        meta: { filter: "select" },
      }),
      testCol.accessor((x) => (x.isFree ? "Free" : "Paid plans"), {
        id: "access",
        header: "Access",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.isFree ? <Badge tone="good">free</Badge> : <Badge>plans</Badge>,
      }),
      testCol.accessor((x) => x.opensAt ?? "", {
        id: "opens",
        header: "Opens",
        cell: ({ row }) => <span className="whitespace-nowrap">{when(row.original.opensAt)}</span>,
      }),
      testCol.accessor((x) => x._count.questions, {
        id: "questions",
        header: "Questions",
        meta: { align: "end" },
      }),
      testCol.accessor("totalMarks", { header: "Marks", meta: { align: "end" } }),
    ],
    [],
  );
  return (
    <DataTable
      tableId="mock-tests"
      columns={columns}
      data={rows}
      getRowId={(x) => x.id}
      onRowClick={(x) => onOpen(x.id)}
      rowLabel={(x) => x.titleEn}
      initialSorting={[{ id: "opens", desc: true }]}
      searchPlaceholder="Search tests"
      isLoading={query.isLoading}
      error={query.error}
      onRetry={() => void query.refetch()}
      exportName="mock-tests"
      empty={{
        title: "No tests yet",
        description: (
          <>
            Tests are assembled from a blueprint.{" "}
            <button type="button" className="text-accent hover:underline" onClick={onNoBlueprint}>
              Go to blueprints
            </button>
          </>
        ),
      }}
    />
  );
}

function TestPanel({ id, paperId, onClose }: { id: string; paperId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const test = useQuery({ queryKey: ["test", id], queryFn: () => api<TestDetail>(`/tests/${id}`) });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["test", id] }),
      queryClient.invalidateQueries({ queryKey: ["tests", paperId] }),
    ]);
  const swap = useMutation({
    mutationFn: (position: number) =>
      api(`/tests/${id}/swap`, { method: "POST", body: { position } }),
    onSuccess: refresh,
  });
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/tests/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api(`/tests/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      onClose();
      await queryClient.invalidateQueries({ queryKey: ["tests", paperId] });
    },
  });

  if (!test.data)
    return (
      <Modal title="Test" onClose={onClose}>
        {test.error ? (
          <ErrorNote error={test.error} />
        ) : (
          <p className="py-6 text-center text-sm text-text-muted">Loading…</p>
        )}
      </Modal>
    );
  const data = test.data;
  const draft = data.status === "DRAFT";
  const editable = draft || data.status === "SCHEDULED";
  const problems =
    patch.error instanceof ApiError
      ? ((patch.error.body as { details?: string[] }).details ?? [])
      : [];

  function schedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    patch.mutate({
      opensAt: fromLocalInput(form.get("opensAt")),
      closesAt: fromLocalInput(form.get("closesAt")),
      resultsAt: fromLocalInput(form.get("resultsAt")),
      status: "SCHEDULED",
    });
  }

  return (
    <Modal
      size="xl"
      title={data.titleEn}
      subtitle={`${plural(data.questions.length, "question")} · ${plural(data.totalMarks, "mark")} · ${data.durationMinutes} min · ${kindLabel(data.kind)}${data.isFree ? " · free" : ""}`}
      badges={
        <Badge tone={statusTone[data.status]}>{STATUS_LABEL[data.status].toLowerCase()}</Badge>
      }
      onClose={onClose}
      footer={
        draft ? (
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm(`Delete the draft test “${data.titleEn}”?`)) remove.mutate();
            }}
          >
            <Trash2 size={16} aria-hidden />
            Delete draft
          </Button>
        ) : undefined
      }
    >
      {!editable ? (
        <Details
          items={[
            { label: "Opened", value: when(data.opensAt) },
            { label: "Closed", value: when(data.closesAt) },
            { label: "Results", value: when(data.resultsAt) },
          ]}
        />
      ) : null}
      <ErrorNote error={remove.error} />

      {editable ? (
        <form onSubmit={schedule} className="rounded-lg border border-border p-3">
          <p className="mb-2 text-sm font-semibold">
            Window <span className="font-normal text-text-muted">(your local time)</span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              <Label>Opens</Label>
              <Input
                name="opensAt"
                type="datetime-local"
                defaultValue={toLocalInput(data.opensAt)}
              />
            </label>
            <label>
              <Label>Closes</Label>
              <Input
                name="closesAt"
                type="datetime-local"
                defaultValue={toLocalInput(data.closesAt)}
              />
            </label>
            <label>
              <Label hint="optional">Results</Label>
              <Input
                name="resultsAt"
                type="datetime-local"
                defaultValue={toLocalInput(data.resultsAt)}
              />
            </label>
            <div className="flex items-end gap-2">
              <Button type="submit" variant="primary" disabled={patch.isPending}>
                {draft ? "Schedule" : "Update window"}
              </Button>
              {draft ? null : (
                <Button
                  onClick={() => patch.mutate({ status: "DRAFT" })}
                  disabled={patch.isPending}
                >
                  Back to draft
                </Button>
              )}
            </div>
          </div>
          {problems.length ? (
            <ul className="mt-2 list-disc pl-5 text-sm text-wrong">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <ErrorNote error={patch.error} />
          )}
        </form>
      ) : null}

      <ErrorNote error={swap.error} />
      {data.sections.map((section) => (
        <div key={section.id} className="mt-5">
          <p className="mb-2 text-sm font-semibold">
            {section.titleEn}{" "}
            <span className="font-normal text-text-muted">
              {section.questionCount} × {section.marksPerQuestion}
              {section.negativeMark ? `, −${section.negativeMark} per wrong` : ""}
            </span>
          </p>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {data.questions
              .filter((q) => q.sectionId === section.id)
              .map((q) => (
                <li key={q.position} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <span className="w-8 shrink-0 text-right text-text-muted tabular-nums">
                    {q.position + 1}.
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2">{q.stem}</p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      Q#{q.number} · {q.topic ?? "no topic"}
                    </p>
                  </div>
                  <Badge>{q.difficulty.toLowerCase()}</Badge>
                  {q.pyqYear ? <Badge tone="accent">PYQ {q.pyqYear}</Badge> : null}
                  {draft ? (
                    <Button
                      variant="ghost"
                      title="Replace with another question of the same level"
                      disabled={swap.isPending}
                      onClick={() => swap.mutate(q.position)}
                      className="h-7 px-2"
                    >
                      <RefreshCw size={14} aria-hidden />
                      <span className="sr-only">Swap question {q.position + 1}</span>
                    </Button>
                  ) : null}
                </li>
              ))}
          </ol>
        </div>
      ))}
    </Modal>
  );
}

// ---- Series -------------------------------------------------------------------------------------

const seriesCol = columnHelper<TestSeries>();

function Series({
  paperId,
  query,
}: {
  paperId: string;
  query: ReturnType<typeof useQuery<TestSeries[]>>;
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/test-series", { method: "POST", body: { examPaperId: paperId, ...body } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["series", paperId] });
      setAdding(false);
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const titleEn = String(form.get("titleEn")).trim();
    create.mutate({
      titleEn,
      titleAs: String(form.get("titleAs")).trim() || null,
      slug: titleEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, ""),
    });
  }
  const columns = useMemo<DataTableColumn<TestSeries>[]>(
    () => [
      seriesCol.accessor("titleEn", {
        header: "Series",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div>
            <p className="font-semibold">{row.original.titleEn}</p>
            {row.original.titleAs ? (
              <p lang="as" className="font-assamese text-xs text-text-muted">
                {row.original.titleAs}
              </p>
            ) : null}
          </div>
        ),
      }),
      seriesCol.accessor("slug", { header: "Link name" }),
      seriesCol.accessor((x) => x.status.toLowerCase(), {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ getValue }) => <Badge>{getValue()}</Badge>,
      }),
      seriesCol.accessor((x) => x._count.tests, {
        id: "tests",
        header: "Tests",
        meta: { align: "end" },
      }),
    ],
    [],
  );
  return (
    <>
      <DataTable
        tableId="test-series"
        columns={columns}
        data={rows}
        getRowId={(x) => x.id}
        searchPlaceholder="Search series"
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Add series
          </Button>
        }
        empty={{
          title: "No series yet",
          description: "Group tests into a series, e.g. “ADRE Grade III 2026 — 20 full mocks”.",
        }}
      />
      {adding ? (
        <Modal
          size="md"
          title="Add a test series"
          subtitle="Tests join a series when you assemble them."
          onClose={() => setAdding(false)}
          footer={
            <>
              <ErrorNote error={create.error} />
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" form="add-series" variant="primary" disabled={create.isPending}>
                Add series
              </Button>
            </>
          }
        >
          <form id="add-series" onSubmit={submit} className="grid gap-3">
            <label>
              <Label>Title</Label>
              <Input
                name="titleEn"
                required
                minLength={2}
                placeholder="ADRE Grade III 2026 — 20 full mocks"
              />
            </label>
            <label>
              <Label hint="optional">Assamese title</Label>
              <Input name="titleAs" lang="as" className="font-assamese" />
            </label>
          </form>
        </Modal>
      ) : null}
    </>
  );
}
