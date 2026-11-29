"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CornerDownRight, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip } from "@/components/display";
import { Modal } from "@/components/modal";
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Select,
  Textarea,
  Toggle,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { Subject, TopicRow } from "@/lib/types";

type View = "all" | "empty" | "unused" | "noAssamese" | "off";

const col = columnHelper<TopicRow>();

export default function TopicsPage() {
  const queryClient = useQueryClient();
  const topics = useQuery({ queryKey: ["all-topics"], queryFn: () => api<TopicRow[]>("/topics") });
  const subjects = useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ subjectId?: string; parent?: TopicRow } | null>(null);
  const rows = useMemo(() => topics.data ?? [], [topics.data]);
  const selected = rows.find((topic) => topic.id === openId) ?? null;
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["all-topics"] }),
      queryClient.invalidateQueries({ queryKey: ["subjects"] }),
      queryClient.invalidateQueries({ queryKey: ["topics"] }),
    ]);
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/topics/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });

  const active = rows.filter((t) => t.isActive);
  const tests: Record<View, (t: TopicRow) => boolean> = {
    all: () => true,
    empty: (t) => t.isActive && t._count.questionTopics === 0,
    unused: (t) => t.isActive && t._count.syllabusTopics === 0,
    noAssamese: (t) => !t.nameAs,
    off: (t) => !t.isActive,
  };
  const shown = rows.filter(tests[view]);
  const stat = (label: string, target: View, hint: string, tone?: "good" | "warn" | "bad") => {
    const value = rows.filter(tests[target]).length;
    return {
      label,
      value,
      hint,
      tone: value ? tone : undefined,
      active: view === target,
      onClick: () => setView(view === target ? "all" : target),
    };
  };

  const columns = useMemo<DataTableColumn<TopicRow>[]>(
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
              <CornerDownRight size={14} className="mt-0.5 shrink-0 text-text-muted" aria-hidden />
            ) : null}
            <div>
              <p className="font-semibold">{row.original.nameEn}</p>
              <p className="text-xs text-text-muted">{row.original.path}</p>
            </div>
          </div>
        ),
      }),
      col.accessor((t) => t.subject.nameEn, {
        id: "subject",
        header: "Subject",
        meta: { filter: "select" },
      }),
      col.accessor((t) => t.nameAs ?? "", {
        id: "assamese",
        header: "Assamese",
        cell: ({ row }) =>
          row.original.nameAs ? (
            <span lang="as" className="font-assamese">
              {row.original.nameAs}
            </span>
          ) : (
            <Badge tone="warn">missing</Badge>
          ),
      }),
      col.accessor((t) => t._count.questionTopics, {
        id: "questions",
        header: "Questions",
        meta: { align: "end" },
        cell: ({ getValue }) =>
          getValue() ? (
            <span className="font-semibold">{getValue()}</span>
          ) : (
            <span className="text-wrong">0</span>
          ),
      }),
      col.accessor((t) => t._count.facts, {
        id: "facts",
        header: "Verified facts",
        meta: { align: "end" },
      }),
      col.accessor((t) => t._count.syllabusTopics, {
        id: "syllabi",
        header: "In syllabi",
        meta: { align: "end" },
        cell: ({ getValue }) =>
          getValue() ? `${getValue()} papers` : <span className="text-text-muted">none</span>,
      }),
      col.accessor((t) => t._count.generationTargets, {
        id: "targets",
        header: "Targets",
        meta: { align: "end" },
      }),
      col.accessor((t) => (t.isActive ? "On" : "Off"), {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.nameEn} switched on`}
            onChange={(isActive) => update.mutate({ id: row.original.id, body: { isActive } })}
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
        title="Subjects & topics"
        description="The shared topic tree. Questions are tagged to a topic, and each paper's syllabus picks the topics it covers. Topics can be renamed or switched off, never moved."
        actions={
          <Button variant="primary" onClick={() => setAdding({})}>
            <Plus size={16} aria-hidden />
            Add a topic
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "Topics on",
            value: active.length,
            hint: `in ${subjects.data?.length ?? 0} subjects`,
            active: view === "all",
            onClick: () => setView("all"),
          },
          stat("No questions yet", "empty", "on, but nothing to practise", "bad"),
          stat("Not in any syllabus", "unused", "no published paper uses them", "warn"),
          stat("Assamese name missing", "noAssamese", "shown in English instead", "warn"),
          stat("Switched off", "off", "hidden everywhere"),
        ]}
      />
      <ErrorNote error={update.error} />
      <DataTable
        tableId="topics"
        columns={columns}
        data={shown}
        getRowId={(topic) => topic.id}
        onRowClick={(topic) => setOpenId(topic.id)}
        rowLabel={(topic) => topic.nameEn}
        searchPlaceholder="Search topics or paths"
        pageSizes={[25, 50, 100]}
        isLoading={topics.isLoading}
        error={topics.error}
        onRetry={() => void topics.refetch()}
        exportName="topics"
        rowClassName={(topic) => (topic.isActive ? undefined : "text-text-muted")}
      />
      {selected ? (
        <TopicModal
          topic={selected}
          children_={rows.filter((t) => t.parentId === selected.id)}
          onClose={() => setOpenId(null)}
          onSave={(body) => update.mutate({ id: selected.id, body })}
          saving={update.isPending}
          error={update.error}
          onAddChild={() => {
            setOpenId(null);
            setAdding({ subjectId: selected.subjectId, parent: selected });
          }}
        />
      ) : null}
      {adding ? (
        <AddTopicModal
          subjects={subjects.data ?? []}
          topics={rows}
          initial={adding}
          onClose={() => setAdding(null)}
          onAdded={async () => {
            await refresh();
            setAdding(null);
          }}
        />
      ) : null}
    </>
  );
}

function TopicModal({
  topic,
  children_,
  onClose,
  onSave,
  saving,
  error,
  onAddChild,
}: {
  topic: TopicRow;
  children_: TopicRow[];
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
  saving: boolean;
  error: unknown;
  onAddChild: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({
      nameEn: String(form.get("nameEn")),
      nameAs: String(form.get("nameAs") || "") || null,
      generationNotes: String(form.get("generationNotes") || "") || null,
    });
  }
  return (
    <Modal
      title={topic.nameEn}
      subtitle={`${topic.subject.nameEn} · ${topic.path}`}
      badges={topic.isActive ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}
      onClose={onClose}
      footer={
        <>
          <div className="mr-auto flex items-center gap-3 text-sm font-semibold">
            <Toggle
              checked={topic.isActive}
              label={`${topic.nameEn} switched on`}
              onChange={(isActive) => onSave({ isActive })}
            />
            <span>{topic.isActive ? "Switched on" : "Switched off"}</span>
          </div>
          <Button onClick={onAddChild}>
            <Plus size={15} aria-hidden />
            Add a subtopic
          </Button>
          <Button type="submit" form="topic-form" variant="primary" disabled={saving}>
            Save
          </Button>
        </>
      }
    >
      <Section title="In use">
        <Details
          columns={4}
          items={[
            { label: "Questions", value: topic._count.questionTopics },
            { label: "Verified facts", value: topic._count.facts },
            { label: "Published syllabi", value: topic._count.syllabusTopics },
            { label: "Generation targets", value: topic._count.generationTargets },
          ]}
        />
        {children_.length ? (
          <p className="mt-3 text-sm text-text-muted">
            Subtopics: {children_.map((c) => c.nameEn).join(", ")}
          </p>
        ) : null}
      </Section>
      <Section title="Edit">
        <ErrorNote error={error} />
        <form id="topic-form" onSubmit={submit} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <Label>Name (English)</Label>
              <Input name="nameEn" defaultValue={topic.nameEn} required minLength={2} />
            </label>
            <label>
              <Label>Name (Assamese)</Label>
              <Input
                name="nameAs"
                defaultValue={topic.nameAs ?? ""}
                lang="as"
                placeholder="অসমীয়া নাম"
                className="font-assamese"
              />
            </label>
          </div>
          <label>
            <Label hint="what the engine should cover, sources, pitfalls">
              Notes for the content engine
            </Label>
            <Textarea name="generationNotes" defaultValue={topic.generationNotes ?? ""} />
          </label>
        </form>
      </Section>
    </Modal>
  );
}

function AddTopicModal({
  subjects,
  topics,
  initial,
  onClose,
  onAdded,
}: {
  subjects: Subject[];
  topics: TopicRow[];
  initial: { subjectId?: string; parent?: TopicRow };
  onClose: () => void;
  onAdded: () => void | Promise<void>;
}) {
  const [subjectId, setSubjectId] = useState(initial.subjectId ?? subjects[0]?.id ?? "");
  const [parentId, setParentId] = useState(initial.parent?.id ?? "");
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/topics", { method: "POST", body }),
    onSuccess: onAdded,
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      subjectId,
      parentId: parentId || null,
      slug: String(form.get("slug")),
      nameEn: String(form.get("nameEn")),
      nameAs: String(form.get("nameAs") || "") || null,
      generationNotes: String(form.get("generationNotes") || "") || null,
    });
  }
  const parents = topics.filter((t) => t.subjectId === subjectId && t.isActive);
  return (
    <Modal
      size="md"
      title={initial.parent ? `Add a subtopic under ${initial.parent.nameEn}` : "Add a topic"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-topic" variant="primary" disabled={create.isPending}>
            Add topic
          </Button>
        </>
      }
    >
      <ErrorNote error={create.error} />
      <form id="add-topic" onSubmit={submit} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <Label>Subject</Label>
            <Select
              value={subjectId}
              onChange={(event) => {
                setSubjectId(event.target.value);
                setParentId("");
              }}
            >
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.nameEn}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label hint="optional">Under</Label>
            <Select value={parentId} onChange={(event) => setParentId(event.target.value)}>
              <option value="">Top level</option>
              {parents.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {"— ".repeat(topic.depth - 1)}
                  {topic.nameEn}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <Label>Name (English)</Label>
            <Input name="nameEn" required minLength={2} autoFocus />
          </label>
          <label>
            <Label hint="optional">Name (Assamese)</Label>
            <Input name="nameAs" lang="as" placeholder="অসমীয়া নাম" className="font-assamese" />
          </label>
        </div>
        <label>
          <Label hint="lowercase words joined by hyphens; can't change later">
            Short name for the path
          </Label>
          <Input
            name="slug"
            required
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            title="lowercase words joined by hyphens"
            placeholder="e.g. ahom-kingdom"
          />
        </label>
        <label>
          <Label hint="optional">Notes for the content engine</Label>
          <Textarea name="generationNotes" />
        </label>
      </form>
    </Modal>
  );
}
