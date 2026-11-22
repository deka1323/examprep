"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  Badge,
  Button,
  Card,
  ErrorNote,
  Input,
  Label,
  PageHeader,
  Textarea,
  cx,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { Subject, Topic } from "@/lib/types";

export default function TopicsPage() {
  const subjects = useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const current = subjectId ?? subjects.data?.[0]?.id ?? null;

  return (
    <>
      <PageHeader
        title="Subjects & topics"
        description="The shared topic tree. Questions are tagged to topics; each exam's syllabus picks the topics it covers. Topics can be renamed or switched off, never moved."
      />
      <ErrorNote error={subjects.error} />
      <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <Card className="h-fit p-1.5">
          {subjects.data?.map((subject) => (
            <button
              key={subject.id}
              type="button"
              onClick={() => setSubjectId(subject.id)}
              className={cx(
                "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm",
                current === subject.id
                  ? "bg-surface-muted font-semibold"
                  : "hover:bg-surface-muted/60",
              )}
            >
              <span className="flex-1">
                {subject.nameEn}
                {subject.nameAs ? (
                  <span className="block font-assamese text-xs font-normal text-text-muted">
                    {subject.nameAs}
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-text-muted">{subject._count.topics}</span>
            </button>
          ))}
        </Card>
        {current ? <TopicTree subjectId={current} /> : null}
      </div>
    </>
  );
}

function TopicTree({ subjectId }: { subjectId: string }) {
  const queryClient = useQueryClient();
  const topics = useQuery({
    queryKey: ["topics", subjectId],
    queryFn: () => api<Topic[]>(`/subjects/${subjectId}/topics`),
  });
  const [addingUnder, setAddingUnder] = useState<string | "root" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["topics", subjectId] });
    void queryClient.invalidateQueries({ queryKey: ["subjects"] });
  };
  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/topics", { method: "POST", body }),
    onSuccess: () => {
      setAddingUnder(null);
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api(`/topics/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });

  function submitNew(event: FormEvent<HTMLFormElement>, parentId: string | null) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      subjectId,
      parentId,
      slug: String(form.get("slug")),
      nameEn: String(form.get("nameEn")),
      nameAs: String(form.get("nameAs") || "") || null,
    });
  }

  const newTopicForm = (parentId: string | null) => (
    <form
      onSubmit={(event) => submitNew(event, parentId)}
      className="my-2 grid gap-2 rounded-lg bg-surface-muted p-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
    >
      <Input name="nameEn" placeholder="Name (English)" required minLength={2} autoFocus />
      <Input name="nameAs" placeholder="অসমীয়া নাম" lang="as" className="font-assamese" />
      <Input
        name="slug"
        placeholder="url-slug"
        required
        pattern="[a-z0-9]+(-[a-z0-9]+)*"
        title="lowercase words joined by hyphens"
      />
      <div className="flex gap-1">
        <Button type="submit" variant="primary" disabled={create.isPending}>
          Add
        </Button>
        <Button variant="ghost" onClick={() => setAddingUnder(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );

  return (
    <Card className="p-4">
      <ErrorNote error={topics.error ?? create.error ?? update.error} />
      <ul className="space-y-0.5">
        {topics.data?.map((topic) => (
          <li key={topic.id} style={{ paddingLeft: (topic.depth - 1) * 20 }}>
            {editing === topic.id ? (
              <form
                className="my-1 grid gap-2 rounded-lg bg-surface-muted p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  update.mutate({
                    id: topic.id,
                    body: {
                      nameEn: String(form.get("nameEn")),
                      nameAs: String(form.get("nameAs") || "") || null,
                      generationNotes: String(form.get("generationNotes") || "") || null,
                    },
                  });
                }}
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input name="nameEn" defaultValue={topic.nameEn} required minLength={2} />
                  <Input
                    name="nameAs"
                    defaultValue={topic.nameAs ?? ""}
                    lang="as"
                    placeholder="অসমীয়া নাম"
                    className="font-assamese"
                  />
                </div>
                <label>
                  <Label hint="what the engine should cover, sources, pitfalls">
                    Notes for the content engine
                  </Label>
                  <Textarea name="generationNotes" defaultValue={topic.generationNotes ?? ""} />
                </label>
                <div className="flex gap-1">
                  <Button type="submit" variant="primary" disabled={update.isPending}>
                    Save
                  </Button>
                  <Button variant="ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <div
                className={cx(
                  "group flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-muted/60",
                  !topic.isActive && "opacity-50",
                )}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => setEditing(topic.id)}
                >
                  <span className="text-sm font-medium">{topic.nameEn}</span>
                  {topic.nameAs ? (
                    <span className="ml-2 font-assamese text-sm text-text-muted">
                      {topic.nameAs}
                    </span>
                  ) : null}
                  <span className="ml-2 text-xs text-text-muted">{topic.path}</span>
                </button>
                <Badge>{topic._count.questionTopics} q</Badge>
                <button
                  type="button"
                  className="text-xs text-text-muted opacity-0 group-hover:opacity-100 focus:opacity-100"
                  onClick={() =>
                    update.mutate({ id: topic.id, body: { isActive: !topic.isActive } })
                  }
                >
                  {topic.isActive ? "Switch off" : "Switch on"}
                </button>
                <button
                  type="button"
                  title="Add a subtopic"
                  className="rounded p-1 text-text-muted opacity-0 group-hover:opacity-100 hover:bg-surface focus:opacity-100"
                  onClick={() => setAddingUnder(topic.id)}
                >
                  <Plus size={14} aria-hidden />
                  <span className="sr-only">Add a subtopic under {topic.nameEn}</span>
                </button>
              </div>
            )}
            {addingUnder === topic.id ? newTopicForm(topic.id) : null}
          </li>
        ))}
      </ul>
      {addingUnder === "root" ? (
        newTopicForm(null)
      ) : (
        <Button variant="ghost" className="mt-2" onClick={() => setAddingUnder("root")}>
          <Plus size={16} aria-hidden /> Add a topic
        </Button>
      )}
    </Card>
  );
}
