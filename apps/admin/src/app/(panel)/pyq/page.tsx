"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { PaperPicker, paperLabel, usePaper } from "@/components/paper-picker";
import { Badge, Button, ErrorNote, Input, Label, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { PyqImport } from "@/lib/types";

const STATUS = {
  PENDING: { label: "Queued", tone: "neutral" },
  PROCESSING: { label: "Reading", tone: "accent" },
  DONE: { label: "Done", tone: "good" },
  FAILED: { label: "Failed", tone: "bad" },
} as const;

/** Queued, or paused at a run budget and waiting to carry on. */
const statusLabel = (item: PyqImport) =>
  item.status === "PENDING" && item.resumeFrom ? "Paused" : STATUS[item.status].label;

const col = columnHelper<PyqImport>();

export default function PyqPage() {
  const queryClient = useQueryClient();
  const imports = useQuery({
    queryKey: ["pyq-imports"],
    queryFn: () => api<PyqImport[]>("/pyq-imports"),
    // Imports finish in the background; keep the list fresh while any are in flight.
    refetchInterval: (query) =>
      query.state.data?.some((i) => i.status === "PENDING" || i.status === "PROCESSING")
        ? 30_000
        : false,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api(`/pyq-imports/${id}/retry`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pyq-imports"] }),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => imports.data ?? [], [imports.data]);
  const selected = rows.find((i) => i.id === openId) ?? null;
  const count = (status: PyqImport["status"]) => rows.filter((i) => i.status === status).length;
  const drafted = rows.reduce((n, i) => n + (i.draftsCreated ?? 0), 0);

  const columns = useMemo<DataTableColumn<PyqImport>[]>(
    () => [
      col.accessor((i) => paperLabel(i.examPaper.exam, i.examPaper), {
        id: "paper",
        header: "Paper",
        meta: { filter: "select", alwaysVisible: true },
        cell: ({ getValue }) => <span className="font-semibold">{getValue()}</span>,
      }),
      col.accessor((i) => String(i.year), {
        id: "year",
        header: "Year",
        meta: { filter: "select" },
      }),
      col.accessor(statusLabel, {
        id: "status",
        header: "Status",
        meta: { filter: "select" },
        cell: ({ row }) => {
          const item = row.original;
          const paused = item.status === "PENDING" && item.resumeFrom;
          return (
            <div>
              <Badge tone={paused ? "warn" : STATUS[item.status].tone}>{statusLabel(item)}</Badge>
              {paused ? (
                <p className="mt-0.5 text-xs text-text-muted">from question {item.resumeFrom}</p>
              ) : null}
            </div>
          );
        },
      }),
      col.accessor((i) => (i.answerKeyUrl ? "With key" : "No key"), {
        id: "key",
        header: "Answer key",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.answerKeyUrl ? (
            <Badge tone="good">with key</Badge>
          ) : (
            <Badge tone="warn">no key</Badge>
          ),
      }),
      col.accessor((i) => i.questionsFound ?? 0, {
        id: "found",
        header: "Questions",
        meta: { align: "end" },
        cell: ({ row }) => row.original.questionsFound ?? "—",
      }),
      col.accessor((i) => i.draftsCreated ?? 0, {
        id: "drafted",
        header: "Drafted",
        meta: { align: "end" },
        cell: ({ row }) => row.original.draftsCreated ?? "—",
      }),
      col.accessor("createdAt", {
        header: "Added",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Previous-year papers"
        description="Official question papers to import. The engine reads each one (every 30 minutes on the live server), and its questions go to the review queue marked PYQ with the year. Questions that need a figure are skipped."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Add a paper
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "Papers",
            value: rows.length,
            hint: `${new Set(rows.map((i) => i.examPaperId)).size} exam papers`,
          },
          {
            label: "Waiting",
            value: count("PENDING"),
            hint: "queued or paused",
            tone: count("PENDING") ? "warn" : undefined,
          },
          { label: "Done", value: count("DONE"), hint: "read and drafted", tone: "good" },
          {
            label: "Failed",
            value: count("FAILED"),
            hint: "retry from the paper",
            tone: count("FAILED") ? "bad" : undefined,
          },
          { label: "Questions drafted", value: drafted, hint: "sent to the review queue" },
        ]}
      />
      <DataTable
        tableId="pyq-imports"
        columns={columns}
        data={rows}
        getRowId={(i) => i.id}
        onRowClick={(i) => setOpenId(i.id)}
        rowLabel={(i) => `${paperLabel(i.examPaper.exam, i.examPaper)} ${i.year}`}
        initialSorting={[{ id: "year", desc: true }]}
        searchPlaceholder="Search papers"
        isLoading={imports.isLoading}
        error={imports.error}
        onRetry={() => void imports.refetch()}
        exportName="previous-year-papers"
        empty={{
          title: "No papers added yet",
          description:
            "Official papers are the best guide to what each exam really asks. Without an answer key, answers are worked out and checked, and need a closer look in review.",
        }}
      />
      {selected ? (
        <Modal
          title={`${paperLabel(selected.examPaper.exam, selected.examPaper)} · ${selected.year}`}
          subtitle="Previous-year paper"
          badges={<Badge tone={STATUS[selected.status].tone}>{statusLabel(selected)}</Badge>}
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
              {selected.status === "DONE" ? (
                <Link
                  href="/review"
                  className="inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-sm font-semibold text-on-accent hover:opacity-90"
                >
                  Review the drafts
                </Link>
              ) : null}
            </>
          }
        >
          <Section title="Import">
            <Details
              items={[
                { label: "Questions found", value: selected.questionsFound ?? "—" },
                { label: "Drafts created", value: selected.draftsCreated ?? "—" },
                {
                  label: "Carries on from",
                  value: selected.resumeFrom ? `question ${selected.resumeFrom}` : "—",
                },
                { label: "Added", value: <When value={selected.createdAt} /> },
                { label: "Finished", value: <When value={selected.finishedAt} /> },
              ]}
            />
            {selected.error ? (
              <p className="mt-3 rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
                {selected.error}
              </p>
            ) : null}
          </Section>
          <Section title="Files">
            <ul className="space-y-1.5 text-sm">
              <li>
                <a
                  href={selected.paperUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 break-all text-accent"
                >
                  Question paper <ExternalLink size={13} aria-hidden />
                </a>
              </li>
              <li>
                {selected.answerKeyUrl ? (
                  <a
                    href={selected.answerKeyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 break-all text-accent"
                  >
                    Answer key <ExternalLink size={13} aria-hidden />
                  </a>
                ) : (
                  <span className="text-text-muted">
                    No answer key: answers are worked out and checked.
                  </span>
                )}
              </li>
            </ul>
          </Section>
        </Modal>
      ) : null}
      {adding ? <AddPaperModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function AddPaperModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [paperId, setPaperId] = usePaper();
  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) => api("/pyq-imports", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pyq-imports"] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    add.mutate({
      examPaperId: String(form.get("examPaperId")),
      year: Number(form.get("year")),
      paperUrl: String(form.get("paperUrl")).trim(),
      answerKeyUrl: String(form.get("answerKeyUrl")).trim() || null,
    });
  }
  return (
    <Modal
      size="md"
      title="Add a previous-year paper"
      subtitle="Prefer the board's own copy. Series A–D of one paper hold the same questions: one series is enough."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-pyq" variant="primary" disabled={add.isPending}>
            Add paper
          </Button>
        </>
      }
    >
      <ErrorNote error={add.error} />
      <form id="add-pyq" onSubmit={submit} className="grid gap-3">
        <PaperPicker name="examPaperId" value={paperId} onChange={setPaperId} />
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
          <Label>Question paper link</Label>
          <Input name="paperUrl" type="url" required placeholder="https://…/paper.pdf" />
        </label>
        <label>
          <Label hint="recommended">Official answer key link</Label>
          <Input name="answerKeyUrl" type="url" placeholder="https://…/answer-key.pdf" />
        </label>
      </form>
    </Modal>
  );
}
