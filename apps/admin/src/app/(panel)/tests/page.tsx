"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { PaperPicker, usePaper } from "@/components/paper-picker";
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

export default function TestsPage() {
  const [paperId, setPaperId] = usePaper();
  const [openTest, setOpenTest] = useState("");
  return (
    <>
      <PageHeader
        title="Mock tests"
        description="Blueprints follow the paper’s published syllabus. Assembly picks published questions to the blueprint’s difficulty mix, weighted by topic, and avoids questions used in this paper’s recent tests."
      />
      <Card className="mb-6 p-4">
        <PaperPicker
          value={paperId}
          onChange={(id) => {
            setPaperId(id);
            setOpenTest("");
          }}
        />
      </Card>
      {paperId ? (
        <div className="space-y-8">
          <Blueprints paperId={paperId} onAssembled={setOpenTest} />
          <Tests paperId={paperId} openId={openTest} onOpen={setOpenTest} />
          <Series paperId={paperId} />
        </div>
      ) : (
        <EmptyState title="Choose a paper">
          Blueprints, tests and series are kept per paper.
        </EmptyState>
      )}
    </>
  );
}

// ---- Blueprints ---------------------------------------------------------------------------------

function Blueprints({
  paperId,
  onAssembled,
}: {
  paperId: string;
  onAssembled: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const blueprints = useQuery({
    queryKey: ["blueprints", paperId],
    queryFn: () => api<Blueprint[]>(`/papers/${paperId}/blueprints`),
  });
  const [draft, setDraft] = useState<BlueprintConfig | null>(null);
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
  const [assembling, setAssembling] = useState("");

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Blueprints</h2>
        {draft ? null : (
          <Button onClick={() => suggest.mutate()} disabled={suggest.isPending}>
            <Plus size={16} aria-hidden />
            New blueprint
          </Button>
        )}
      </div>
      <ErrorNote error={blueprints.error ?? suggest.error} />
      {draft ? (
        <BlueprintForm
          initial={draft}
          pending={save.isPending}
          error={save.error}
          onCancel={() => setDraft(null)}
          onSave={(body) => save.mutate(body)}
        />
      ) : null}
      {blueprints.data?.length === 0 && !draft ? (
        <EmptyState title="No blueprints yet">
          A blueprint says how a mock is built: sections, marks and the difficulty mix. New ones
          start from the published syllabus.
        </EmptyState>
      ) : null}
      <div className="space-y-3">
        {blueprints.data?.map((blueprint) => {
          const questions = blueprint.config.sections.reduce((n, s) => n + s.questionCount, 0);
          const marks = blueprint.config.sections.reduce(
            (n, s) => n + s.questionCount * s.marksPerQuestion,
            0,
          );
          const mix = blueprint.config.difficultyMix;
          return (
            <Card key={blueprint.id} className="p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{blueprint.name}</p>
                  <p className="text-sm text-text-muted">
                    {plural(questions, "question")} · {plural(marks, "mark")} ·{" "}
                    {blueprint.config.durationMinutes} min · mix {mix.EASY}/{mix.MEDIUM}/{mix.HARD}{" "}
                    · syllabus v{blueprint.syllabus.version}
                    {blueprint.syllabus.status === "PUBLISHED" ? "" : " (not current)"} ·{" "}
                    {blueprint._count.tests} tests
                  </p>
                </div>
                <Button
                  variant={assembling === blueprint.id ? "ghost" : "primary"}
                  onClick={() => setAssembling(assembling === blueprint.id ? "" : blueprint.id)}
                >
                  {assembling === blueprint.id ? "Cancel" : "Assemble a test"}
                </Button>
              </div>
              <ul className="mt-2 flex flex-wrap gap-2">
                {blueprint.config.sections.map((section) => (
                  <li key={section.subjectId}>
                    <Badge>
                      {section.titleEn}: {section.questionCount} × {section.marksPerQuestion}
                      {section.negativeMark ? ` (−${section.negativeMark})` : ""}
                    </Badge>
                  </li>
                ))}
              </ul>
              {assembling === blueprint.id ? (
                <Assemble
                  blueprint={blueprint}
                  paperId={paperId}
                  onDone={(testId) => {
                    setAssembling("");
                    onAssembled(testId);
                  }}
                />
              ) : null}
            </Card>
          );
        })}
      </div>
    </section>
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
    <Card className="mb-4 space-y-4 p-4">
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
    </Card>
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
    <form onSubmit={submit} className="mt-4 space-y-3 border-t border-border pt-4">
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

function Tests({
  paperId,
  openId,
  onOpen,
}: {
  paperId: string;
  openId: string;
  onOpen: (id: string) => void;
}) {
  const tests = useQuery({
    queryKey: ["tests", paperId],
    queryFn: () => api<TestRow[]>(`/papers/${paperId}/tests`),
  });
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">Tests</h2>
      <ErrorNote error={tests.error} />
      {tests.data?.length === 0 ? (
        <EmptyState title="No tests yet">Assemble one from a blueprint above.</EmptyState>
      ) : null}
      {tests.data?.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2.5">Test</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Opens</th>
                <th className="px-4 py-2.5 text-right">Questions</th>
                <th className="px-4 py-2.5 text-right">Marks</th>
              </tr>
            </thead>
            <tbody>
              {tests.data.map((test) => (
                <tr
                  key={test.id}
                  className={`border-b border-border last:border-0 ${test.id === openId ? "bg-surface-muted" : ""}`}
                >
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => onOpen(test.id === openId ? "" : test.id)}
                      aria-expanded={test.id === openId}
                    >
                      {test.titleEn}
                    </button>
                    <span className="block text-xs text-text-muted">
                      {test.kind.replace("_", " ").toLowerCase()}
                      {test.series ? ` · ${test.series.titleEn}` : ""}
                      {test.isFree ? " · free" : ""}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={statusTone[test.status]}>
                      {test.status.replace("_", " ").toLowerCase()}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-text-muted">{when(test.opensAt)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{test._count.questions}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{test.totalMarks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {openId ? (
        <TestPanel key={openId} id={openId} paperId={paperId} onClose={() => onOpen("")} />
      ) : null}
    </section>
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

  if (!test.data) return <ErrorNote error={test.error} />;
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
    <Card className="mt-4 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold">{data.titleEn}</h3>
          <p className="text-sm text-text-muted">
            {plural(data.questions.length, "question")} · {plural(data.totalMarks, "mark")} ·{" "}
            {data.durationMinutes} min
          </p>
        </div>
        {draft ? (
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm(`Delete the draft test “${data.titleEn}”?`)) remove.mutate();
            }}
          >
            <Trash2 size={16} aria-hidden />
            Delete draft
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <ErrorNote error={remove.error} />

      {editable ? (
        <form onSubmit={schedule} className="mt-4 rounded-lg border border-border p-3">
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
    </Card>
  );
}

// ---- Series -------------------------------------------------------------------------------------

function Series({ paperId }: { paperId: string }) {
  const queryClient = useQueryClient();
  const series = useQuery({
    queryKey: ["series", paperId],
    queryFn: () => api<TestSeries[]>(`/papers/${paperId}/test-series`),
  });
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/test-series", { method: "POST", body: { examPaperId: paperId, ...body } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["series", paperId] }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const titleEn = String(form.get("titleEn")).trim();
    create.mutate(
      {
        titleEn,
        titleAs: String(form.get("titleAs")).trim() || null,
        slug: titleEn
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      },
      { onSuccess: () => (event.target as HTMLFormElement).reset() },
    );
  }
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">Test series</h2>
      <Card className="p-4">
        {series.data?.length ? (
          <ul className="mb-4 flex flex-wrap gap-2">
            {series.data.map((s) => (
              <li key={s.id}>
                <Badge>
                  {s.titleEn} · {s._count.tests} tests
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-sm text-text-muted">
            Group tests into a series, e.g. “ADRE Grade III 2026 — 20 full mocks”.
          </p>
        )}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="min-w-56 flex-1">
            <Label>Title</Label>
            <Input name="titleEn" required minLength={2} />
          </label>
          <label className="min-w-56 flex-1">
            <Label hint="optional">Assamese title</Label>
            <Input name="titleAs" lang="as" className="font-assamese" />
          </label>
          <Button type="submit" disabled={create.isPending}>
            Add series
          </Button>
        </form>
        <ErrorNote error={series.error ?? create.error} />
      </Card>
    </section>
  );
}
