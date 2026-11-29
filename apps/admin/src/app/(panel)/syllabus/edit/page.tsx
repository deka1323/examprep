"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";

import { PaperPicker, usePaper } from "@/components/paper-picker";
import { WeightSuggestionPanel } from "@/components/weight-suggestion";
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
import { api, ApiError } from "@/lib/api";
import type { Level, Subject, SyllabusDetail, SyllabusSummary, Topic } from "@/lib/types";

const LEVELS: Level[] = ["EASY", "MEDIUM", "HARD"];

interface TopicRow {
  topicId: string;
  weight: number;
  maxDifficulty: Level;
  includeDescendants: boolean;
}

interface SubjectRow {
  subjectId: string;
  questionCount: number | null;
  marks: number | null;
  weightagePct: number | null;
  titleEn: string | null;
  titleAs: string | null;
  topics: TopicRow[];
}

const statusTone = { DRAFT: "warn", PUBLISHED: "good", ARCHIVED: "neutral" } as const;

/** Problems the API reports when publishing (422 with a list of reasons). */
function details(error: unknown): string[] {
  if (error instanceof ApiError && Array.isArray((error.body as { details?: unknown }).details)) {
    return (error.body as { details: string[] }).details;
  }
  return [];
}

export default function SyllabusEditPage() {
  return (
    <Suspense>
      <SyllabusEditor />
    </Suspense>
  );
}

/** The full editor for one paper's syllabus versions; the paper comes from `?paper=`. */
function SyllabusEditor() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const [rememberedPaper, rememberPaper] = usePaper();
  const paperId = params.get("paper") ?? rememberedPaper;
  const setPaperId = (id: string) => {
    rememberPaper(id);
    router.replace(`/syllabus/edit?paper=${id}`);
  };
  const [openId, setOpenId] = useState(params.get("version") ?? "");
  const versions = useQuery({
    queryKey: ["syllabi", paperId],
    queryFn: () => api<SyllabusSummary[]>(`/papers/${paperId}/syllabi`),
    enabled: Boolean(paperId),
  });
  // Open the newest version (the draft being worked on, or the live one) unless one was chosen.
  const shownId = versions.data?.some((v) => v.id === openId)
    ? openId
    : (versions.data?.[0]?.id ?? "");

  const create = useMutation({
    mutationFn: (copyFromId?: string) =>
      api<{ id: string }>(`/papers/${paperId}/syllabi`, {
        method: "POST",
        body: copyFromId ? { copyFromId } : {},
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["syllabi", paperId] });
      setOpenId(created.id);
    },
  });
  const hasDraft = versions.data?.some((v) => v.status === "DRAFT");
  const published = versions.data?.find((v) => v.status === "PUBLISHED");

  return (
    <>
      <Link
        href="/syllabus"
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-text-muted hover:text-text"
      >
        <ArrowLeft size={15} aria-hidden />
        All papers
      </Link>
      <PageHeader
        title="Edit syllabus"
        description="The paper's pattern and the subjects and topics it covers. Students follow the published version; edits happen in a draft, which replaces it when published."
      />
      <Card className="mb-6 flex flex-wrap items-end gap-3 p-4">
        <PaperPicker value={paperId} onChange={setPaperId} className="min-w-72 flex-1" />
        {paperId && !hasDraft ? (
          <Button
            variant="primary"
            disabled={create.isPending}
            onClick={() => create.mutate(published?.id)}
          >
            <Plus size={16} aria-hidden />
            {published ? `New version from v${published.version}` : "Start a syllabus"}
          </Button>
        ) : null}
      </Card>
      <ErrorNote error={versions.error ?? create.error} />
      {paperId && versions.data?.length === 0 ? (
        <EmptyState title="No syllabus yet">
          Start one, then add the subjects and topics from the official notification.
        </EmptyState>
      ) : null}
      {versions.data?.length ? (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Versions">
          {versions.data.map((version) => (
            <button
              key={version.id}
              type="button"
              role="tab"
              aria-selected={version.id === shownId}
              onClick={() => setOpenId(version.id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${version.id === shownId ? "border-accent bg-surface" : "border-border text-text-muted hover:bg-surface-muted"}`}
            >
              v{version.version}
              <Badge tone={statusTone[version.status]}>{version.status.toLowerCase()}</Badge>
            </button>
          ))}
        </div>
      ) : null}
      {shownId ? (
        <VersionEditor key={shownId} id={shownId} paperId={paperId} onOpen={setOpenId} />
      ) : null}
    </>
  );
}

function VersionEditor({
  id,
  paperId,
  onOpen,
}: {
  id: string;
  paperId: string;
  onOpen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const syllabus = useQuery({
    queryKey: ["syllabus", id],
    queryFn: () => api<SyllabusDetail>(`/syllabi/${id}`),
  });
  const subjects = useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
  // Unsaved edits; null means "showing what is saved".
  const [edited, setEdited] = useState<SubjectRow[] | null>(null);
  const dirty = edited !== null;
  const rows: SubjectRow[] | null =
    edited ??
    syllabus.data?.subjects.map((s) => ({
      subjectId: s.subjectId,
      questionCount: s.questionCount,
      marks: s.marks,
      weightagePct: s.weightagePct,
      titleEn: s.titleEn,
      titleAs: s.titleAs,
      topics: s.topics.map(({ topicId, weight, maxDifficulty, includeDescendants }) => ({
        topicId,
        weight,
        maxDifficulty,
        includeDescendants,
      })),
    })) ??
    null;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["syllabus", id] }),
      queryClient.invalidateQueries({ queryKey: ["syllabi", paperId] }),
      queryClient.invalidateQueries({ queryKey: ["syllabus-overview"] }),
    ]);
  const savePattern = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/syllabi/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const saveStructure = useMutation({
    mutationFn: () =>
      api(`/syllabi/${id}/structure`, { method: "PUT", body: { subjects: rows ?? [] } }),
    onSuccess: async () => {
      await refresh();
      setEdited(null);
    },
  });
  const publish = useMutation({
    mutationFn: () => api(`/syllabi/${id}/publish`, { method: "POST" }),
    onSuccess: refresh,
  });

  if (!syllabus.data || !rows) return <ErrorNote error={syllabus.error} />;
  const editable = syllabus.data.status === "DRAFT";
  const update = (next: SubjectRow[]) => setEdited(next);
  const used = new Set(rows.map((r) => r.subjectId));
  const subjectName = (subjectId: string) =>
    subjects.data?.find((s) => s.id === subjectId)?.nameEn ?? "Subject";
  const countSum = rows.reduce((sum, r) => sum + (r.questionCount ?? 0), 0);

  return (
    <div className="space-y-4">
      <Pattern
        syllabus={syllabus.data}
        editable={editable}
        onSave={(body) => savePattern.mutate(body)}
        pending={savePattern.isPending}
      />
      <ErrorNote error={savePattern.error} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          Subjects{" "}
          <span className="text-sm font-normal text-text-muted">
            {countSum} questions across {rows.length} subjects
            {syllabus.data.totalQuestions ? ` · paper has ${syllabus.data.totalQuestions}` : ""}
          </span>
        </h2>
        {editable ? (
          <div className="flex items-center gap-2">
            <Select
              aria-label="Add a subject"
              className="w-56"
              value=""
              onChange={(event) =>
                update([
                  ...rows,
                  {
                    subjectId: event.target.value,
                    questionCount: null,
                    marks: null,
                    weightagePct: null,
                    titleEn: null,
                    titleAs: null,
                    topics: [],
                  },
                ])
              }
            >
              <option value="">Add a subject…</option>
              {subjects.data
                ?.filter((s) => !used.has(s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nameEn}
                  </option>
                ))}
            </Select>
            <Button
              variant="primary"
              disabled={!dirty || saveStructure.isPending}
              onClick={() => saveStructure.mutate()}
            >
              {dirty ? "Save subjects" : "Saved"}
            </Button>
          </div>
        ) : null}
      </div>
      <ErrorNote error={saveStructure.error} />

      {rows.length === 0 ? (
        <EmptyState title="No subjects yet">
          Add each subject the paper tests, with its question count and the topics it covers.
        </EmptyState>
      ) : null}
      {rows.map((row, index) => (
        <SubjectCard
          key={row.subjectId}
          row={row}
          name={subjectName(row.subjectId)}
          editable={editable}
          onChange={(next) => update(rows.map((r, i) => (i === index ? next : r)))}
          onRemove={() => update(rows.filter((_, i) => i !== index))}
        />
      ))}

      {editable ? (
        <Card className="space-y-3 p-4">
          <h2 className="font-semibold">Publish</h2>
          {syllabus.data.problems.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-caution">
              {syllabus.data.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">
              Ready. Publishing replaces the current version for students; the old one is archived.
            </p>
          )}
          {details(publish.error).length ? null : <ErrorNote error={publish.error} />}
          <Button
            variant="primary"
            disabled={dirty || syllabus.data.problems.length > 0 || publish.isPending}
            onClick={() => publish.mutate()}
            title={dirty ? "Save the subjects first" : undefined}
          >
            Publish v{syllabus.data.version}
          </Button>
        </Card>
      ) : null}
      {syllabus.data.status !== "ARCHIVED" ? (
        <WeightSuggestionPanel
          syllabusId={id}
          isDraft={editable}
          dirty={dirty}
          onSaved={(savedId) => {
            setEdited(null);
            onOpen(savedId);
          }}
        />
      ) : null}
      {syllabus.data.status === "PUBLISHED" ? <CreateTargets syllabusId={id} /> : null}
    </div>
  );
}

function numberOrNull(value: FormDataEntryValue | null) {
  const text = String(value ?? "").trim();
  return text === "" ? null : Number(text);
}

function Pattern({
  syllabus,
  editable,
  onSave,
  pending,
}: {
  syllabus: SyllabusDetail;
  editable: boolean;
  onSave: (body: Record<string, unknown>) => void;
  pending: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      totalQuestions: numberOrNull(form.get("totalQuestions")),
      totalMarks: numberOrNull(form.get("totalMarks")),
      durationMinutes: numberOrNull(form.get("durationMinutes")),
      negativeMarkPerWrong: numberOrNull(form.get("negativeMarkPerWrong")) ?? 0,
      notes: String(form.get("notes") ?? "").trim() || null,
    });
  }
  return (
    <Card className="p-4">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <fieldset disabled={!editable} className="contents">
          <label>
            <Label>Questions</Label>
            <Input
              name="totalQuestions"
              type="number"
              min={1}
              max={500}
              defaultValue={syllabus.totalQuestions ?? ""}
            />
          </label>
          <label>
            <Label>Total marks</Label>
            <Input
              name="totalMarks"
              type="number"
              min={1}
              step="0.5"
              defaultValue={syllabus.totalMarks ?? ""}
            />
          </label>
          <label>
            <Label hint="minutes">Duration</Label>
            <Input
              name="durationMinutes"
              type="number"
              min={5}
              max={360}
              defaultValue={syllabus.durationMinutes ?? ""}
            />
          </label>
          <label>
            <Label hint="marks per wrong answer">Negative marking</Label>
            <Input
              name="negativeMarkPerWrong"
              type="number"
              min={0}
              max={5}
              step="0.01"
              defaultValue={syllabus.negativeMarkPerWrong}
            />
          </label>
          <label className="sm:col-span-2 lg:col-span-3">
            <Label>Notes</Label>
            <Textarea
              name="notes"
              defaultValue={syllabus.notes ?? ""}
              placeholder="Where this comes from, e.g. ADRE notification 2025, page 12"
              className="min-h-9"
            />
          </label>
          {editable ? (
            <div className="flex items-end">
              <Button type="submit" disabled={pending} className="w-full">
                Save pattern
              </Button>
            </div>
          ) : null}
        </fieldset>
      </form>
    </Card>
  );
}

function SubjectCard({
  row,
  name,
  editable,
  onChange,
  onRemove,
}: {
  row: SubjectRow;
  name: string;
  editable: boolean;
  onChange: (row: SubjectRow) => void;
  onRemove: () => void;
}) {
  const topics = useQuery({
    queryKey: ["topics", row.subjectId],
    queryFn: () => api<Topic[]>(`/subjects/${row.subjectId}/topics`),
  });
  const chosen = new Map(row.topics.map((t) => [t.topicId, t]));
  const setTopic = (topicId: string, next: TopicRow | null) =>
    onChange({
      ...row,
      topics: next
        ? chosen.has(topicId)
          ? row.topics.map((t) => (t.topicId === topicId ? next : t))
          : [...row.topics, next]
        : row.topics.filter((t) => t.topicId !== topicId),
    });
  const num = (value: string) => (value.trim() === "" ? null : Number(value));
  // Topics under a chosen topic that includes its sub-topics are covered already.
  const coveredBy = (topic: Topic) =>
    topics.data?.find(
      (other) =>
        other.id !== topic.id &&
        topic.path.startsWith(`${other.path}/`) &&
        chosen.get(other.id)?.includeDescendants,
    );

  return (
    <Card className="p-4">
      <fieldset disabled={!editable} className="contents">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-40 flex-1">
            <p className="font-semibold">{name}</p>
            <p className="text-xs text-text-muted">{row.topics.length} topics chosen</p>
          </div>
          <label className="w-28">
            <Label>Questions</Label>
            <Input
              type="number"
              min={1}
              value={row.questionCount ?? ""}
              onChange={(e) => onChange({ ...row, questionCount: num(e.target.value) })}
            />
          </label>
          <label className="w-28">
            <Label>Marks</Label>
            <Input
              type="number"
              min={0}
              step="0.5"
              value={row.marks ?? ""}
              onChange={(e) => onChange({ ...row, marks: num(e.target.value) })}
            />
          </label>
          <label className="w-56">
            <Label hint="optional">Section title</Label>
            <Input
              value={row.titleEn ?? ""}
              placeholder={name}
              onChange={(e) => onChange({ ...row, titleEn: e.target.value || null })}
            />
          </label>
          {editable ? (
            <Button variant="ghost" onClick={onRemove} title={`Remove ${name}`}>
              <Trash2 size={16} aria-hidden />
              <span className="sr-only">Remove {name}</span>
            </Button>
          ) : null}
        </div>
        <ul className="mt-4 divide-y divide-border border-t border-border">
          {topics.data
            ?.filter((topic) => topic.isActive || chosen.has(topic.id))
            .map((topic) => {
              const picked = chosen.get(topic.id);
              const parent = coveredBy(topic);
              if (!picked && !editable) return null;
              return (
                <li
                  key={topic.id}
                  className="flex flex-wrap items-center gap-3 py-2"
                  style={{ paddingLeft: `${(topic.depth - 1) * 1.25}rem` }}
                >
                  <label className="flex min-w-48 flex-1 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={Boolean(picked)}
                      onChange={(e) =>
                        setTopic(
                          topic.id,
                          e.target.checked
                            ? {
                                topicId: topic.id,
                                weight: 1,
                                maxDifficulty: "HARD",
                                includeDescendants: true,
                              }
                            : null,
                        )
                      }
                    />
                    <span className={parent && !picked ? "text-text-muted" : ""}>
                      {topic.nameEn}
                    </span>
                    {parent && !picked ? (
                      <span className="text-xs text-text-muted">covered by {parent.nameEn}</span>
                    ) : null}
                  </label>
                  {picked ? (
                    <>
                      <label className="flex items-center gap-2 text-xs text-text-muted">
                        Weight
                        <Input
                          type="number"
                          min={0.01}
                          max={100}
                          step="0.5"
                          className="w-20"
                          value={picked.weight}
                          onChange={(e) =>
                            setTopic(topic.id, { ...picked, weight: Number(e.target.value) || 1 })
                          }
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs text-text-muted">
                        Up to
                        <Select
                          className="w-28"
                          value={picked.maxDifficulty}
                          onChange={(e) =>
                            setTopic(topic.id, {
                              ...picked,
                              maxDifficulty: e.target.value as Level,
                            })
                          }
                        >
                          {LEVELS.map((level) => (
                            <option key={level} value={level}>
                              {level.toLowerCase()}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <label className="flex items-center gap-2 text-xs text-text-muted">
                        <input
                          type="checkbox"
                          checked={picked.includeDescendants}
                          onChange={(e) =>
                            setTopic(topic.id, {
                              ...picked,
                              includeDescendants: e.target.checked,
                            })
                          }
                        />
                        with sub-topics
                      </label>
                    </>
                  ) : null}
                </li>
              );
            })}
        </ul>
        {topics.data?.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            This subject has no topics yet: add them on the Subjects &amp; topics page.
          </p>
        ) : null}
      </fieldset>
    </Card>
  );
}

function CreateTargets({ syllabusId }: { syllabusId: string }) {
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ saved: number }>(`/syllabi/${syllabusId}/targets`, { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["targets"] }),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      counts: {
        EASY: Number(form.get("EASY")),
        MEDIUM: Number(form.get("MEDIUM")),
        HARD: Number(form.get("HARD")),
      },
      priority: Number(form.get("priority")),
      scope: String(form.get("scope")),
    });
  }
  return (
    <Card className="p-4">
      <h2 className="font-semibold">Fill the question bank</h2>
      <p className="mt-1 text-sm text-text-muted">
        Sets a generation target for every topic in this syllabus (never lowering an existing one).
        Levels above a topic’s difficulty ceiling are skipped.
      </p>
      <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3">
        {LEVELS.map((level, i) => (
          <label key={level} className="w-28">
            <Label hint="per topic">{level.toLowerCase()}</Label>
            <Input name={level} type="number" min={0} defaultValue={[150, 100, 50][i]} />
          </label>
        ))}
        <label className="w-24">
          <Label>Priority</Label>
          <Input name="priority" type="number" min={0} max={100} defaultValue={60} />
        </label>
        <label className="w-64">
          <Label>For</Label>
          <Select name="scope" defaultValue="all">
            <option value="all">every paper using the topic</option>
            <option value="paper">this paper only</option>
          </Select>
        </label>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          Create targets
        </Button>
        {create.data ? (
          <span className="text-sm text-correct">{create.data.saved} targets saved</span>
        ) : null}
      </form>
      <ErrorNote error={create.error} />
    </Card>
  );
}
