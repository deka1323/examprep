"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent } from "react";

import { PaperPicker, paperLabel, usePaper } from "@/components/paper-picker";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Input,
  Label,
  PageHeader,
} from "@/components/ui";
import { api } from "@/lib/api";
import type { PyqImport } from "@/lib/types";

const tone = { PENDING: "neutral", PROCESSING: "accent", DONE: "good", FAILED: "bad" } as const;

export default function PyqPage() {
  const queryClient = useQueryClient();
  const [paperId, setPaperId] = usePaper();
  const imports = useQuery({
    queryKey: ["pyq-imports"],
    queryFn: () => api<PyqImport[]>("/pyq-imports"),
    // Imports finish in the background; keep the list fresh while any are in flight.
    refetchInterval: (query) =>
      query.state.data?.some((i) => i.status === "PENDING" || i.status === "PROCESSING")
        ? 30_000
        : false,
  });
  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/pyq-imports", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pyq-imports"] }),
  });
  const retry = useMutation({
    mutationFn: (id: string) => api(`/pyq-imports/${id}/retry`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pyq-imports"] }),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    add.mutate(
      {
        examPaperId: String(form.get("examPaperId")),
        year: Number(form.get("year")),
        paperUrl: String(form.get("paperUrl")).trim(),
        answerKeyUrl: String(form.get("answerKeyUrl")).trim() || null,
      },
      { onSuccess: () => formElement.reset() },
    );
  }

  return (
    <>
      <PageHeader
        title="Previous-year papers"
        description="Add an official question paper (PDF link) and, ideally, its official answer key. The engine reads the paper every 30 minutes, and each question goes to the review queue marked PYQ with its year. Questions that need a figure are skipped."
      />
      <Card className="mb-6 p-4">
        <form
          onSubmit={submit}
          className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_8rem]"
        >
          <PaperPicker
            name="examPaperId"
            value={paperId}
            onChange={setPaperId}
            className="sm:col-span-2"
          />
          <label>
            <Label>Year</Label>
            <Input
              name="year"
              type="number"
              min={1990}
              max={new Date().getFullYear()}
              defaultValue={new Date().getFullYear() - 1}
              required
            />
          </label>
          <label>
            <Label>Question paper URL</Label>
            <Input name="paperUrl" type="url" required placeholder="https://…/paper.pdf" />
          </label>
          <label>
            <Label hint="recommended">Official answer key URL</Label>
            <Input name="answerKeyUrl" type="url" placeholder="https://…/answer-key.pdf" />
          </label>
          <Button type="submit" variant="primary" disabled={add.isPending} className="lg:self-end">
            Add paper
          </Button>
        </form>
        <ErrorNote error={add.error} />
      </Card>

      <ErrorNote error={imports.error ?? retry.error} />
      {imports.data?.length === 0 ? (
        <EmptyState title="No papers added yet">
          Official papers are the best guide to what each exam really asks. Without an answer key,
          answers are worked out and checked, and need a closer look in review.
        </EmptyState>
      ) : null}
      {imports.data?.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="px-4 py-2.5">Paper</th>
                <th className="px-4 py-2.5">Year</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Found / drafted</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {imports.data.map((item) => (
                <tr key={item.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-2.5">
                    <span className="font-medium">
                      {paperLabel(item.examPaper.exam, item.examPaper)}
                    </span>
                    <span className="block text-xs text-text-muted">
                      <a
                        href={item.paperUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:underline"
                      >
                        paper
                      </a>
                      {item.answerKeyUrl ? (
                        <>
                          {" · "}
                          <a
                            href={item.answerKeyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:underline"
                          >
                            answer key
                          </a>
                        </>
                      ) : (
                        " · no answer key"
                      )}
                    </span>
                    {item.error ? (
                      <span className="mt-1 block text-xs text-wrong">{item.error}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{item.year}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={tone[item.status]}>{item.status.toLowerCase()}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {item.questionsFound ?? "—"} / {item.draftsCreated ?? "—"}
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
