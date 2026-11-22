"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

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
import type { GenerationTarget, Subject, Topic } from "@/lib/types";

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

  return (
    <>
      <PageHeader
        title="Generation targets"
        description="How many published questions the bank should hold per topic and difficulty. The daily engine run fills the biggest gaps first, highest priority first."
      />
      <AddTarget onSave={(body) => save.mutate(body)} pending={save.isPending} />
      <ErrorNote error={targets.error ?? save.error} />
      {targets.data?.length === 0 ? (
        <EmptyState title="No targets yet">
          Add a target above, for example 200 easy questions on Percentage.
        </EmptyState>
      ) : null}
      {targets.data?.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2.5">Topic</th>
                <th className="px-4 py-2.5">Difficulty</th>
                <th className="px-4 py-2.5">Paper</th>
                <th className="px-4 py-2.5 text-right">Published / target</th>
                <th className="px-4 py-2.5 text-right">Priority</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {targets.data.map((target) => {
                const progress = Math.min(target.published / Math.max(target.targetCount, 1), 1);
                return (
                  <tr key={target.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{target.topic.nameEn}</span>
                      <span className="block text-xs text-text-muted">{target.topic.path}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge>{target.difficulty}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-text-muted">
                      {target.examPaper
                        ? `${target.examPaper.exam.code}/${target.examPaper.code}`
                        : "all papers"}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {target.published} / {target.targetCount}
                      <span className="mt-1 ml-auto block h-1.5 w-24 overflow-hidden rounded-full bg-surface-muted">
                        <span
                          className="block h-full bg-accent"
                          style={{ width: `${progress * 100}%` }}
                        />
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{target.priority}</td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          save.mutate({
                            topicId: target.topicId,
                            examPaperId: target.examPaperId,
                            difficulty: target.difficulty,
                            targetCount: target.targetCount,
                            priority: target.priority,
                            isEnabled: !target.isEnabled,
                          })
                        }
                      >
                        <Badge tone={target.isEnabled ? "good" : "neutral"}>
                          {target.isEnabled ? "On" : "Paused"}
                        </Badge>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ) : null}
    </>
  );
}

function AddTarget({
  onSave,
  pending,
}: {
  onSave: (body: Record<string, unknown>) => void;
  pending: boolean;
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
    <Card className="mb-6 p-4">
      <form
        onSubmit={submit}
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_0.8fr_0.7fr_0.7fr_auto]"
      >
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
                  {"  ".repeat(topic.depth - 1)}
                  {topic.nameEn}
                </option>
              ))}
          </Select>
        </label>
        <label>
          <Label>Difficulty</Label>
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
          <Label>Priority</Label>
          <Input name="priority" type="number" min={0} max={100} defaultValue={50} required />
        </label>
        <Button type="submit" variant="primary" disabled={pending}>
          Save target
        </Button>
      </form>
    </Card>
  );
}
