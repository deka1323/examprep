"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Progress, StatStrip } from "@/components/display";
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
import type { GenerationTarget, Subject, Topic } from "@/lib/types";

const LEVEL_LABEL = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" } as const;
const subjectOf = (t: GenerationTarget) => t.topic.path.split("/")[0]?.replaceAll("-", " ") ?? "";
const gap = (t: GenerationTarget) => Math.max(t.targetCount - t.published, 0);
const share = (t: GenerationTarget) => t.published / Math.max(t.targetCount, 1);

type View = "all" | "behind" | "done" | "paused";
const col = columnHelper<GenerationTarget>();

export default function TargetsPage() {
  const queryClient = useQueryClient();
  const targets = useQuery({
    queryKey: ["targets"],
    queryFn: () => api<GenerationTarget[]>("/generation-targets"),
  });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/generation-targets", { method: "PUT", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["targets"] }),
  });
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => targets.data ?? [], [targets.data]);
  const selected = rows.find((t) => t.id === openId) ?? null;

  const bodyOf = (t: GenerationTarget, patch: Record<string, unknown> = {}) => ({
    topicId: t.topicId,
    examPaperId: t.examPaperId,
    difficulty: t.difficulty,
    targetCount: t.targetCount,
    priority: t.priority,
    isEnabled: t.isEnabled,
    ...patch,
  });

  const on = rows.filter((t) => t.isEnabled);
  const wanted = on.reduce((n, t) => n + t.targetCount, 0);
  const have = on.reduce((n, t) => n + Math.min(t.published, t.targetCount), 0);
  const tests: Record<View, (t: GenerationTarget) => boolean> = {
    all: () => true,
    behind: (t) => t.isEnabled && share(t) < 0.25,
    done: (t) => share(t) >= 1,
    paused: (t) => !t.isEnabled,
  };
  const pick = (target: View) => ({
    active: view === target,
    onClick: () => setView(view === target ? "all" : target),
  });

  const columns = useMemo<DataTableColumn<GenerationTarget>[]>(
    () => [
      col.accessor((t) => t.topic.nameEn, {
        id: "topic",
        header: "Topic",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-44">
            <p className="font-semibold">{row.original.topic.nameEn}</p>
            <p className="text-xs text-text-muted">{row.original.topic.path}</p>
          </div>
        ),
      }),
      col.accessor(subjectOf, {
        id: "subject",
        header: "Subject",
        meta: { filter: "select" },
        cell: ({ getValue }) => <span className="capitalize">{getValue()}</span>,
      }),
      col.accessor("difficulty", {
        header: "Level",
        meta: {
          filter: "select",
          filterOptions: (["EASY", "MEDIUM", "HARD"] as const).map((v) => ({
            value: v,
            label: LEVEL_LABEL[v],
          })),
        },
        cell: ({ row }) => <Badge>{LEVEL_LABEL[row.original.difficulty]}</Badge>,
      }),
      col.accessor(
        (t) => (t.examPaper ? `${t.examPaper.exam.code} / ${t.examPaper.code}` : "All papers"),
        {
          id: "paper",
          header: "For",
          meta: { filter: "select" },
        },
      ),
      col.accessor(share, {
        id: "progress",
        header: "Progress",
        cell: ({ row }) => (
          <div className="min-w-40">
            <p className="text-xs tabular-nums">
              <span className="font-semibold">{row.original.published}</span> of{" "}
              {row.original.targetCount}
            </p>
            <Progress value={row.original.published} max={row.original.targetCount} />
          </div>
        ),
      }),
      col.accessor(gap, { id: "gap", header: "Still needed", meta: { align: "end" } }),
      col.accessor("priority", { header: "Priority", meta: { align: "end" } }),
      col.accessor((t) => (t.isEnabled ? "On" : "Paused"), {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isEnabled}
            label={`Target for ${row.original.topic.nameEn} on`}
            onChange={(isEnabled) => save.mutate(bodyOf(row.original, { isEnabled }))}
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
        title="Generation targets"
        description="How many published questions the bank should hold per topic and level. Each night the engine writes questions for the targets furthest behind, highest priority first."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Add a target
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "Targets on",
            value: on.length,
            hint: `${rows.length - on.length} paused`,
            ...pick("all"),
          },
          {
            label: "Bank progress",
            value: wanted ? `${Math.round((have / wanted) * 100)}%` : "—",
            hint: `${have.toLocaleString()} of ${wanted.toLocaleString()} questions`,
            tone: "accent",
          },
          {
            label: "Far behind",
            value: rows.filter(tests.behind).length,
            hint: "under a quarter done",
            tone: rows.some(tests.behind) ? "bad" : undefined,
            ...pick("behind"),
          },
          {
            label: "Reached",
            value: rows.filter(tests.done).length,
            hint: "target met",
            tone: "good",
            ...pick("done"),
          },
          {
            label: "Paused",
            value: rows.filter(tests.paused).length,
            hint: "skipped by the engine",
            ...pick("paused"),
          },
        ]}
      />
      <ErrorNote error={save.error} />
      <DataTable
        tableId="targets"
        columns={columns}
        data={rows.filter(tests[view])}
        getRowId={(t) => t.id}
        onRowClick={(t) => setOpenId(t.id)}
        rowLabel={(t) => `${t.topic.nameEn}, ${LEVEL_LABEL[t.difficulty]}`}
        initialSorting={[{ id: "priority", desc: true }]}
        searchPlaceholder="Search topics"
        pageSizes={[25, 50, 100]}
        isLoading={targets.isLoading}
        error={targets.error}
        onRetry={() => void targets.refetch()}
        exportName="generation-targets"
        rowClassName={(t) => (t.isEnabled ? undefined : "text-text-muted")}
        empty={{
          title: "No targets yet",
          description: "Add one, or create targets for a whole syllabus from the syllabus editor.",
        }}
      />
      {selected ? (
        <TargetModal
          target={selected}
          onClose={() => setOpenId(null)}
          onSave={(patch) =>
            save.mutate(bodyOf(selected, patch), { onSuccess: () => setOpenId(null) })
          }
          saving={save.isPending}
          error={save.error}
        />
      ) : null}
      {adding ? (
        <AddTargetModal
          onClose={() => setAdding(false)}
          onSave={(body) => save.mutate(body, { onSuccess: () => setAdding(false) })}
          saving={save.isPending}
          error={save.error}
        />
      ) : null}
    </>
  );
}

function TargetModal({
  target,
  onClose,
  onSave,
  saving,
  error,
}: {
  target: GenerationTarget;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => void;
  saving: boolean;
  error: unknown;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      targetCount: Number(form.get("targetCount")),
      priority: Number(form.get("priority")),
      isEnabled: form.get("isEnabled") === "on",
    });
  }
  return (
    <Modal
      size="md"
      title={`${target.topic.nameEn} · ${LEVEL_LABEL[target.difficulty]}`}
      subtitle={target.topic.path}
      badges={target.isEnabled ? <Badge tone="good">On</Badge> : <Badge>Paused</Badge>}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="target-form" variant="primary" disabled={saving}>
            Save
          </Button>
        </>
      }
    >
      <Details
        items={[
          { label: "Published", value: target.published },
          { label: "Still needed", value: gap(target) },
          {
            label: "For",
            value: target.examPaper
              ? `${target.examPaper.exam.code} / ${target.examPaper.code}`
              : "All papers",
          },
        ]}
      />
      <div className="my-4">
        <Progress value={target.published} max={target.targetCount} />
      </div>
      <ErrorNote error={error} />
      <form id="target-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Target</Label>
          <Input
            name="targetCount"
            type="number"
            min={0}
            max={100000}
            defaultValue={target.targetCount}
            required
          />
        </label>
        <label>
          <Label hint="0–100, higher first">Priority</Label>
          <Input
            name="priority"
            type="number"
            min={0}
            max={100}
            defaultValue={target.priority}
            required
          />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="isEnabled" defaultChecked={target.isEnabled} />
          The engine works on this target
        </label>
      </form>
    </Modal>
  );
}

function AddTargetModal({
  onClose,
  onSave,
  saving,
  error,
}: {
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
  saving: boolean;
  error: unknown;
}) {
  const subjects = useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
  const [subjectId, setSubjectId] = useState("");
  const topics = useQuery({
    queryKey: ["topics", subjectId],
    queryFn: () => api<Topic[]>(`/subjects/${subjectId}/topics`),
    enabled: Boolean(subjectId),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      topicId: String(form.get("topicId")),
      difficulty: String(form.get("difficulty")),
      targetCount: Number(form.get("targetCount")),
      priority: Number(form.get("priority")),
    });
  }
  return (
    <Modal
      size="md"
      title="Add a target"
      subtitle="For a whole paper at once, use “Fill the question bank” in its syllabus editor."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-target" variant="primary" disabled={saving}>
            Save target
          </Button>
        </>
      }
    >
      <ErrorNote error={error} />
      <form id="add-target" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Subject</Label>
          <Select value={subjectId} onChange={(event) => setSubjectId(event.target.value)} required>
            <option value="">Choose…</option>
            {subjects.data?.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.nameEn}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label>Topic</Label>
          <Select name="topicId" required disabled={!topics.data}>
            {topics.data
              ?.filter((topic) => topic.isActive)
              .map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {"— ".repeat(topic.depth - 1)}
                  {topic.nameEn}
                </option>
              ))}
          </Select>
        </label>
        <label>
          <Label>Level</Label>
          <Select name="difficulty" defaultValue="EASY">
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </Select>
        </label>
        <label>
          <Label>Target</Label>
          <Input
            name="targetCount"
            type="number"
            min={1}
            max={100000}
            defaultValue={200}
            required
          />
        </label>
        <label>
          <Label hint="0–100">Priority</Label>
          <Input name="priority" type="number" min={0} max={100} defaultValue={50} required />
        </label>
      </form>
    </Modal>
  );
}
