"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Section, StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, ErrorNote, Input, Label, PageHeader, Textarea } from "@/components/ui";
import { api } from "@/lib/api";

interface Release {
  build: number;
  version: string;
  minSupportedBuild: number;
  notesEn: string | null;
  notesAs: string | null;
  releasedAt: string;
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const col = columnHelper<Release>();

/**
 * Android releases: the newest one is what the app offers as an update, its minimum supported
 * build blocks anything older, and each release's notes are the app's "What's new" sheet.
 */
export default function ReleasesPage() {
  const releases = useQuery({
    queryKey: ["releases"],
    queryFn: () => api<{ releases: Release[] }>("/releases").then((r) => r.releases),
  });
  const [adding, setAdding] = useState(false);
  const [openBuild, setOpenBuild] = useState<number | null>(null);
  const rows = useMemo(() => releases.data ?? [], [releases.data]);
  const latest = rows[0] ?? null;
  const selected = rows.find((r) => r.build === openBuild) ?? null;

  const columns = useMemo<DataTableColumn<Release>[]>(
    () => [
      col.accessor("build", {
        header: "Build",
        meta: { alwaysVisible: true, align: "end" },
        cell: ({ row }) => (
          <span className="flex items-center justify-end gap-2 tabular-nums font-semibold">
            {row.original.build === latest?.build ? <Badge tone="good">newest</Badge> : null}
            {row.original.build}
          </span>
        ),
      }),
      col.accessor("version", { header: "Version" }),
      col.accessor("minSupportedBuild", {
        header: "Oldest build allowed",
        meta: { align: "end" },
        cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
      }),
      col.accessor((r) => r.notesEn ?? "", {
        id: "notes",
        header: "What's new",
        cell: ({ row }) =>
          row.original.notesEn || row.original.notesAs ? (
            <span className="line-clamp-2 text-xs">
              {row.original.notesEn ?? row.original.notesAs}
            </span>
          ) : (
            <span className="text-xs text-text-muted">no notes (no sheet)</span>
          ),
      }),
      col.accessor("releasedAt", {
        header: "Recorded",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [latest?.build],
  );

  return (
    <>
      <PageHeader
        title="App releases"
        description="Record a build here once its Play rollout reaches everyone. The app then offers it to older builds as an update, and shows its notes as “What's new” after updating. Raising the oldest build allowed blocks every older build with a “Please update” screen — use it only for breaking API changes or security fixes."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden />
            Record release
          </Button>
        }
      />
      <StatStrip
        items={[
          {
            label: "Newest build",
            value: latest ? `${latest.build}` : "—",
            hint: latest ? `version ${latest.version}` : "nothing recorded yet",
          },
          {
            label: "Oldest build allowed",
            value: latest ? latest.minSupportedBuild : "—",
            hint: "older builds must update",
            tone: latest && latest.minSupportedBuild > 1 ? "warn" : undefined,
          },
          { label: "Releases", value: rows.length, hint: "recorded" },
        ]}
      />
      <DataTable
        tableId="releases"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.build)}
        onRowClick={(r) => setOpenBuild(r.build)}
        rowLabel={(r) => `Build ${r.build}`}
        searchPlaceholder="Search releases"
        isLoading={releases.isLoading}
        error={releases.error}
        onRetry={() => void releases.refetch()}
        exportName="releases"
        empty={{ title: "No releases recorded yet" }}
      />
      {adding ? <ReleaseModal latest={latest} onClose={() => setAdding(false)} /> : null}
      {selected ? (
        <ReleaseModal latest={latest} release={selected} onClose={() => setOpenBuild(null)} />
      ) : null}
    </>
  );
}

function ReleaseModal({
  latest,
  release,
  onClose,
}: {
  latest: Release | null;
  release?: Release;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const editing = release !== undefined;
  const currentMin = latest?.minSupportedBuild ?? 1;
  const [minimum, setMinimum] = useState(String(release?.minSupportedBuild ?? currentMin));
  const raises = editing
    ? release.build === latest?.build && Number(minimum) > currentMin
    : Number(minimum) > currentMin;
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editing
        ? api(`/releases/${release.build}`, { method: "PATCH", body })
        : api("/releases", { method: "POST", body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["releases"] });
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/releases/${release?.build}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["releases"] });
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (
      raises &&
      !window.confirm(
        `Every build below ${minimum} will be blocked until the student updates from Play. Continue?`,
      )
    ) {
      return;
    }
    const body = {
      version: text(form, "version"),
      minSupportedBuild: Number(minimum),
      notesEn: text(form, "notesEn") || null,
      notesAs: text(form, "notesAs") || null,
    };
    save.mutate(editing ? body : { build: Number(text(form, "build")), ...body });
  }

  return (
    <Modal
      size="lg"
      title={editing ? `Build ${release.build}` : "Record a release"}
      subtitle={
        editing
          ? `Version ${release.version}`
          : "The build number is the versionCode uploaded to Play Console."
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={save.error ?? remove.error} />
          {editing ? (
            <Button
              variant="danger"
              className="mr-auto"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Delete the record of build ${release.build}?`)) remove.mutate();
              }}
            >
              Delete
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="release" variant="primary" disabled={save.isPending}>
            {editing ? "Save" : "Record release"}
          </Button>
        </>
      }
    >
      <form id="release" onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        {editing ? null : (
          <label>
            <Label hint="versionCode">Build</Label>
            <Input
              name="build"
              type="number"
              min={(latest?.build ?? 0) + 1}
              required
              defaultValue={latest ? latest.build + 1 : 1}
            />
          </label>
        )}
        <label>
          <Label hint="e.g. 1.4.0">Version</Label>
          <Input name="version" required defaultValue={release?.version ?? ""} />
        </label>
        <label>
          <Label hint={`now ${currentMin}`}>Oldest build allowed</Label>
          <Input
            name="minSupportedBuild"
            type="number"
            min="1"
            required
            value={minimum}
            onChange={(e) => setMinimum(e.target.value)}
          />
        </label>
        {raises ? (
          <p className="text-sm text-wrong sm:col-span-3">
            This blocks every build below {minimum}: students on them see “Please update” and
            can&apos;t use the app until they update from Play.
          </p>
        ) : null}
        <div className="sm:col-span-3">
          <Section title="What's new">
            <p className="mb-2 text-xs text-text-muted">
              Shown once after a student updates to this build. Leave both empty for a quiet release
              (bug fixes). One point per line.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                <Label>English</Label>
                <Textarea
                  name="notesEn"
                  rows={5}
                  maxLength={1000}
                  defaultValue={release?.notesEn ?? ""}
                />
              </label>
              <label>
                <Label>অসমীয়া</Label>
                <Textarea
                  name="notesAs"
                  rows={5}
                  maxLength={1000}
                  defaultValue={release?.notesAs ?? ""}
                />
              </label>
            </div>
          </Section>
        </div>
      </form>
    </Modal>
  );
}
