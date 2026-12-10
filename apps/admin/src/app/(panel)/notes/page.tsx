"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileText, Plus, Trash2, Upload } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { PaperPicker, paperLabel, usePaper } from "@/components/paper-picker";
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
import { api, ApiError } from "@/lib/api";
import type { Note, Subject } from "@/lib/types";

const MAX_MB = 25;
const col = columnHelper<Note>();
const size = (bytes: number) =>
  bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

export default function NotesPage() {
  const queryClient = useQueryClient();
  const notes = useQuery({ queryKey: ["notes"], queryFn: () => api<Note[]>("/notes") });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<Note> }) =>
      api(`/notes/${id}`, { method: "PATCH", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notes"] }),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = useMemo(() => notes.data ?? [], [notes.data]);
  const selected = rows.find((n) => n.id === openId) ?? null;
  const published = rows.filter((n) => n.isPublished).length;

  const columns = useMemo<DataTableColumn<Note>[]>(
    () => [
      col.accessor("titleEn", {
        header: "Title",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <span className="flex items-center gap-2 font-semibold">
            <FileText size={15} className="text-text-muted" aria-hidden />
            {row.original.titleEn}
          </span>
        ),
      }),
      col.accessor((n) => paperLabel(n.examPaper.exam, n.examPaper), {
        id: "paper",
        header: "Paper",
        meta: { filter: "select" },
      }),
      col.accessor((n) => n.subject?.nameEn ?? "Whole paper", {
        id: "subject",
        header: "Subject",
        meta: { filter: "select" },
      }),
      col.accessor((n) => (n.language === "AS" ? "Assamese" : "English"), {
        id: "language",
        header: "Language",
        meta: { filter: "select" },
      }),
      col.accessor((n) => n.sizeBytes, {
        id: "size",
        header: "Size",
        meta: { align: "end" },
        cell: ({ getValue }) => size(getValue()),
      }),
      col.accessor((n) => (n.isPublished ? "Published" : "Hidden"), {
        id: "status",
        header: "Students see it",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isPublished}
            label={`Publish ${row.original.titleEn}`}
            onChange={(isPublished) =>
              update.mutate({ id: row.original.id, body: { isPublished } })
            }
          />
        ),
      }),
      col.accessor("updatedAt", {
        header: "Updated",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [update],
  );

  return (
    <>
      <PageHeader
        title="Notes"
        description="Study notes as PDFs, per exam paper and subject. Students read them in the app's Notes tab and can keep them for offline reading. Only published notes are shown."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Upload notes
          </Button>
        }
      />
      <ErrorNote error={update.error} />
      <StatStrip
        items={[
          {
            label: "Notes",
            value: rows.length,
            hint: `${new Set(rows.map((n) => n.examPaperId)).size} exam papers`,
            Icon: FileText,
          },
          { label: "Published", value: published, hint: "students see these", tone: "good" },
          {
            label: "Hidden",
            value: rows.length - published,
            hint: "drafts or withdrawn",
            tone: rows.length - published ? "warn" : undefined,
          },
          {
            label: "Total size",
            value: size(rows.reduce((n, r) => n + r.sizeBytes, 0)),
            hint: "stored on the server",
          },
        ]}
      />
      <DataTable
        tableId="notes"
        columns={columns}
        data={rows}
        getRowId={(n) => n.id}
        onRowClick={(n) => setOpenId(n.id)}
        rowLabel={(n) => n.titleEn}
        initialSorting={[{ id: "updatedAt", desc: true }]}
        searchPlaceholder="Search notes"
        isLoading={notes.isLoading}
        error={notes.error}
        onRetry={() => void notes.refetch()}
        exportName="notes"
        empty={{
          title: "No notes yet",
          description: `Upload a PDF (up to ${MAX_MB} MB) for an exam paper. Start with the subjects students ask about most.`,
        }}
      />
      {selected ? <NoteModal note={selected} onClose={() => setOpenId(null)} /> : null}
      {adding ? <UploadModal onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function useSubjects() {
  return useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
}

function NoteModal({ note, onClose }: { note: Note; onClose: () => void }) {
  const queryClient = useQueryClient();
  const subjects = useSubjects();
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/notes/${note.id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notes"] });
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/notes/${note.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notes"] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({
      titleEn: String(form.get("titleEn")).trim(),
      titleAs: String(form.get("titleAs")).trim() || null,
      subjectId: String(form.get("subjectId")) || null,
      language: String(form.get("language")),
      sortOrder: Number(form.get("sortOrder")) || 0,
    });
  }
  return (
    <Modal
      size="md"
      title={note.titleEn}
      subtitle={paperLabel(note.examPaper.exam, note.examPaper)}
      badges={
        <Badge tone={note.isPublished ? "good" : "warn"}>
          {note.isPublished ? "Published" : "Hidden"}
        </Badge>
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error ?? remove.error} />
          <Button
            onClick={() => {
              if (window.confirm(`Delete “${note.titleEn}”? Students lose it at once.`))
                remove.mutate();
            }}
            disabled={remove.isPending}
          >
            <Trash2 size={15} aria-hidden />
            Delete
          </Button>
          <Button type="submit" form="edit-note" variant="primary" disabled={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <Section title="File">
        <Details
          items={[
            { label: "Size", value: size(note.sizeBytes) },
            { label: "Uploaded", value: <When value={note.createdAt} /> },
            {
              label: "Preview",
              value: (
                <a
                  href={`/admin/v1/notes/${note.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent"
                >
                  Open the PDF <ExternalLink size={13} aria-hidden />
                </a>
              ),
            },
          ]}
        />
      </Section>
      <form id="edit-note" onSubmit={submit} className="grid gap-3">
        <NoteFields defaults={note} subjects={subjects.data ?? []} />
      </form>
    </Modal>
  );
}

function NoteFields({ defaults, subjects }: { defaults?: Partial<Note>; subjects: Subject[] }) {
  return (
    <>
      <label>
        <Label>Title (English)</Label>
        <Input name="titleEn" required maxLength={200} defaultValue={defaults?.titleEn} />
      </label>
      <label>
        <Label hint="optional">Title (Assamese)</Label>
        <Input name="titleAs" maxLength={200} defaultValue={defaults?.titleAs ?? ""} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <Label>Subject</Label>
          <Select name="subjectId" defaultValue={defaults?.subjectId ?? ""}>
            <option value="">Whole paper</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nameEn}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <Label>Written in</Label>
          <Select name="language" defaultValue={defaults?.language ?? "EN"}>
            <option value="EN">English</option>
            <option value="AS">Assamese</option>
          </Select>
        </label>
      </div>
      <label>
        <Label hint="lower comes first">Order</Label>
        <Input name="sortOrder" type="number" min={0} defaultValue={defaults?.sortOrder ?? 0} />
      </label>
    </>
  );
}

function UploadModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const subjects = useSubjects();
  const [paperId, setPaperId] = usePaper();
  const [fileName, setFileName] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: async (form: FormData) => {
      const response = await fetch("/admin/v1/notes", {
        method: "POST",
        credentials: "same-origin",
        body: form,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new ApiError(response.status, body);
      return body as Note;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["notes"] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    form.set(
      "meta",
      JSON.stringify({
        examPaperId: String(fields.get("examPaperId")),
        titleEn: String(fields.get("titleEn")).trim(),
        titleAs: String(fields.get("titleAs")).trim() || null,
        subjectId: String(fields.get("subjectId")) || null,
        language: String(fields.get("language")),
        sortOrder: Number(fields.get("sortOrder")) || 0,
        isPublished: fields.get("isPublished") === "on",
      }),
    );
    upload.mutate(form);
  }
  return (
    <Modal
      size="md"
      title="Upload notes"
      subtitle={`A PDF up to ${MAX_MB} MB. Students can keep it on their phone for offline reading.`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="upload-note" variant="primary" disabled={upload.isPending}>
            <Upload size={15} aria-hidden />
            {upload.isPending ? "Uploading…" : "Upload"}
          </Button>
        </>
      }
    >
      <ErrorNote error={upload.error} />
      <form id="upload-note" onSubmit={submit} className="grid gap-3">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed border-border bg-surface-muted/40 px-4 py-6 text-center hover:border-accent">
          <Upload size={22} className="text-accent" aria-hidden />
          <span className="text-sm font-semibold">{fileName ?? "Choose a PDF"}</span>
          <span className="text-xs text-text-muted">PDF only, up to {MAX_MB} MB</span>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf"
            required
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              setFileName(file ? `${file.name} · ${size(file.size)}` : null);
            }}
          />
        </label>
        <PaperPicker name="examPaperId" value={paperId} onChange={setPaperId} />
        <NoteFields subjects={subjects.data ?? []} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isPublished" defaultChecked className="size-4" />
          Publish now (students see it at once)
        </label>
      </form>
    </Modal>
  );
}
