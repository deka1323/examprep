"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ExternalLink, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Progress, Section, StatStrip, Tabs, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, ErrorNote, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { SyllabusDetail, SyllabusOverviewRow, SyllabusSummary } from "@/lib/types";

type Status = "live" | "live+draft" | "draft" | "none";
type View = "all" | Status | "off";

const STATUS: Record<Status, { label: string; tone: "good" | "warn" | "neutral" | "bad" }> = {
  live: { label: "Published", tone: "good" },
  "live+draft": { label: "Published, draft waiting", tone: "warn" },
  draft: { label: "Draft only", tone: "warn" },
  none: { label: "No syllabus", tone: "bad" },
};

const statusOf = (row: SyllabusOverviewRow): Status =>
  row.live ? (row.draft ? "live+draft" : "live") : row.draft ? "draft" : "none";

/** Practice-ready when switched on and a syllabus is live. */
const isOn = (row: SyllabusOverviewRow) => row.paperActive && row.exam.isActive;

const pattern = (s: SyllabusOverviewRow["live"]) =>
  s
    ? [
        s.totalQuestions ? `${s.totalQuestions} Q` : null,
        s.totalMarks ? `${s.totalMarks} marks` : null,
        s.durationMinutes ? `${s.durationMinutes} min` : null,
      ]
        .filter(Boolean)
        .join(" · ") || "—"
    : "—";

const col = columnHelper<SyllabusOverviewRow>();

export default function SyllabusPage() {
  const overview = useQuery({
    queryKey: ["syllabus-overview"],
    queryFn: () => api<SyllabusOverviewRow[]>("/syllabus-overview"),
  });
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => overview.data ?? [], [overview.data]);
  const selected = rows.find((row) => row.paperId === openId) ?? null;

  const counts = useMemo(() => {
    const by = (test: (row: SyllabusOverviewRow) => boolean) => rows.filter(test).length;
    return {
      all: rows.length,
      live: by((r) => Boolean(r.live)),
      drafts: by((r) => Boolean(r.draft)),
      none: by((r) => !r.live && !r.draft),
      off: by((r) => !isOn(r)),
      ready: by((r) => isOn(r) && Boolean(r.live)),
    };
  }, [rows]);

  const shown = rows.filter((row) => {
    if (view === "all") return true;
    if (view === "off") return !isOn(row);
    if (view === "draft") return Boolean(row.draft);
    if (view === "live") return Boolean(row.live);
    return statusOf(row) === view;
  });

  const columns = useMemo<DataTableColumn<SyllabusOverviewRow>[]>(
    () => [
      col.accessor((row) => row.exam.nameEn, {
        id: "exam",
        header: "Exam",
        meta: { filter: "select", alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-36">
            <p className="font-semibold">{row.original.exam.nameEn}</p>
            <p className="text-xs text-text-muted">{row.original.exam.body}</p>
          </div>
        ),
      }),
      col.accessor("paperName", {
        header: "Paper",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-32">
            <p>{row.original.paperName}</p>
            {row.original.qualificationLevel ? (
              <p className="text-xs text-text-muted">
                {row.original.qualificationLevel.replaceAll("_", " ").toLowerCase()} qualification
              </p>
            ) : null}
          </div>
        ),
      }),
      col.accessor(statusOf, {
        id: "status",
        header: "Syllabus",
        meta: {
          filter: "select",
          filterOptions: (Object.keys(STATUS) as Status[]).map((value) => ({
            value,
            label: STATUS[value].label,
          })),
          csv: (value) => STATUS[value as Status].label,
        },
        cell: ({ row }) => {
          const status = statusOf(row.original);
          const version = row.original.live?.version ?? row.original.draft?.version;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
              {version ? <span className="text-xs text-text-muted">v{version}</span> : null}
            </div>
          );
        },
      }),
      col.accessor((row) => (isOn(row) ? "On" : "Off"), {
        id: "students",
        header: "Students",
        meta: { filter: "select" },
        cell: ({ row }) =>
          isOn(row.original) ? (
            <Badge tone="good">On</Badge>
          ) : (
            <Badge>{row.original.exam.isActive ? "Paper off" : "Exam off"}</Badge>
          ),
      }),
      col.accessor((row) => pattern(row.live ?? row.draft), {
        id: "pattern",
        header: "Pattern",
        enableSorting: false,
        cell: ({ getValue }) => <span className="whitespace-nowrap">{getValue()}</span>,
      }),
      col.accessor((row) => (row.live ?? row.draft)?.negativeMarkPerWrong ?? null, {
        id: "negative",
        header: "Wrong answer",
        meta: { align: "end" },
        cell: ({ getValue }) => {
          const value = getValue();
          return value === null ? "—" : value === 0 ? "no penalty" : `−${value}`;
        },
      }),
      col.accessor((row) => (row.live ?? row.draft)?.subjects ?? 0, {
        id: "subjects",
        header: "Sections",
        meta: { align: "end" },
      }),
      col.accessor("bankQuestions", {
        header: "Questions",
        meta: { align: "end" },
        cell: ({ row }) => {
          const paperLength = row.original.live?.totalQuestions ?? 0;
          return (
            <div className="flex flex-col items-end">
              <span className="font-semibold">{row.original.bankQuestions}</span>
              {paperLength ? (
                <span className="text-xs text-text-muted">
                  {(row.original.bankQuestions / paperLength).toFixed(1)}× a paper
                </span>
              ) : null}
            </div>
          );
        },
      }),
      col.accessor("pyqQuestions", { header: "Past-paper Qs", meta: { align: "end" } }),
      col.accessor((row) => row.nextExam?.startsAt ?? null, {
        id: "nextExam",
        header: "Next exam",
        sortFn: "datetime",
        cell: ({ row }) =>
          row.original.nextExam ? (
            <span className="whitespace-nowrap">
              {new Date(row.original.nextExam.startsAt).toLocaleDateString()}
              {row.original.nextExam.isTentative ? " (tentative)" : ""}
            </span>
          ) : (
            <span className="text-text-muted">Not announced</span>
          ),
      }),
      col.accessor((row) => (row.draft ?? row.live)?.updatedAt ?? null, {
        id: "updated",
        header: "Updated",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  const stat = (
    label: string,
    value: number,
    target: View,
    hint: string,
    tone?: "good" | "warn" | "bad",
  ) => ({
    label,
    value,
    hint,
    tone,
    active: view === target,
    onClick: () => setView(view === target ? "all" : target),
  });

  return (
    <>
      <PageHeader
        title="Syllabus"
        description="Every exam paper, its syllabus and whether students can practise it. Choose a paper to see its pattern, sections and topics, publish a draft or open the editor."
      />
      <StatStrip
        items={[
          stat("Exam papers", counts.all, "all", "in the catalogue"),
          stat("Ready to practise", counts.ready, "live", "switched on, syllabus live", "good"),
          stat(
            "Drafts waiting",
            counts.drafts,
            "draft",
            "to review and publish",
            counts.drafts ? "warn" : undefined,
          ),
          stat(
            "No syllabus",
            counts.none,
            "none",
            "nothing to practise",
            counts.none ? "bad" : undefined,
          ),
          stat("Switched off", counts.off, "off", "hidden from students"),
        ]}
      />
      {view !== "all" ? (
        <p className="mb-3 text-sm text-text-muted">
          Showing {shown.length} of {rows.length} papers.{" "}
          <button
            type="button"
            className="font-semibold text-accent"
            onClick={() => setView("all")}
          >
            Show all
          </button>
        </p>
      ) : null}
      <DataTable
        tableId="syllabus-overview"
        columns={columns}
        data={shown}
        getRowId={(row) => row.paperId}
        onRowClick={(row) => setOpenId(row.paperId)}
        rowLabel={(row) => `${row.exam.nameEn}, ${row.paperName}`}
        searchPlaceholder="Search exams and papers"
        isLoading={overview.isLoading}
        error={overview.error}
        onRetry={() => void overview.refetch()}
        exportName="syllabus-overview"
        rowClassName={(row) => (isOn(row) ? undefined : "text-text-muted")}
        empty={{ title: "No exam papers", description: "Add exams and papers on the Exams page." }}
      />
      {selected ? <PaperModal row={selected} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

type ModalTab = "overview" | "sections" | "versions";

function PaperModal({ row, onClose }: { row: SyllabusOverviewRow; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ModalTab>("overview");
  const shownId = row.live?.id ?? row.draft?.id ?? null;
  const detail = useQuery({
    queryKey: ["syllabus", shownId],
    queryFn: () => api<SyllabusDetail>(`/syllabi/${shownId}`),
    enabled: Boolean(shownId),
  });
  const draftDetail = useQuery({
    queryKey: ["syllabus", row.draft?.id],
    queryFn: () => api<SyllabusDetail>(`/syllabi/${row.draft?.id}`),
    enabled: Boolean(row.draft && row.draft.id !== shownId),
  });
  const versions = useQuery({
    queryKey: ["syllabi", row.paperId],
    queryFn: () => api<SyllabusSummary[]>(`/papers/${row.paperId}/syllabi`),
  });
  const draftProblems =
    row.draft && row.draft.id === shownId ? detail.data?.problems : draftDetail.data?.problems;
  const publish = useMutation({
    mutationFn: (id: string) => api(`/syllabi/${id}/publish`, { method: "POST" }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["syllabus-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["syllabi", row.paperId] }),
        queryClient.invalidateQueries({ queryKey: ["syllabus"] }),
      ]),
  });
  const status = statusOf(row);
  const s = detail.data;
  const sectionQuestions = s?.subjects.reduce((sum, x) => sum + (x.questionCount ?? 0), 0) ?? 0;
  const editHref = `/syllabus/edit?paper=${row.paperId}${row.draft ? `&version=${row.draft.id}` : ""}`;

  return (
    <Modal
      size="xl"
      title={`${row.exam.nameEn} — ${row.paperName}`}
      subtitle={`${row.exam.body} · ${row.exam.category.replaceAll("_", " ").toLowerCase()}`}
      badges={
        <>
          <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
          {isOn(row) ? <Badge tone="good">On for students</Badge> : <Badge>Off for students</Badge>}
        </>
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={publish.error} />
          {row.draft ? (
            <Button
              variant="secondary"
              disabled={publish.isPending || Boolean(draftProblems?.length)}
              title={draftProblems?.length ? draftProblems.join("; ") : undefined}
              onClick={() => row.draft && publish.mutate(row.draft.id)}
            >
              Publish draft v{row.draft.version}
            </Button>
          ) : null}
          <Link
            href={editHref}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-semibold text-on-accent hover:opacity-90"
          >
            {row.live || row.draft ? (
              <Pencil size={15} aria-hidden />
            ) : (
              <Plus size={15} aria-hidden />
            )}
            {row.draft ? "Edit draft" : row.live ? "Open editor" : "Start a syllabus"}
          </Link>
        </>
      }
    >
      <Tabs<ModalTab>
        label="Syllabus details"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "sections", label: "Sections", count: s?.subjects.length },
          { id: "versions", label: "Versions", count: versions.data?.length },
        ]}
      />
      <ErrorNote error={detail.error} />

      {tab === "overview" ? (
        <>
          {!shownId ? (
            <p className="rounded-lg bg-wrong-surface px-3 py-2 text-sm text-wrong">
              This paper has no syllabus yet, so students can’t practise it. Start one from the
              official notification.
            </p>
          ) : null}
          {row.draft && row.live ? (
            <p className="mb-4 rounded-lg bg-caution-surface px-3 py-2 text-sm text-caution">
              Draft v{row.draft.version} is waiting. Students still see v{row.live.version} until
              it’s published.
              {draftProblems?.length ? ` To fix first: ${draftProblems.join("; ")}.` : ""}
            </p>
          ) : null}
          {s ? (
            <Section title={`Pattern${row.live ? "" : " (draft)"}`}>
              <Details
                columns={4}
                items={[
                  { label: "Questions", value: s.totalQuestions ?? "—" },
                  { label: "Total marks", value: s.totalMarks ?? "—" },
                  {
                    label: "Duration",
                    value: s.durationMinutes ? `${s.durationMinutes} min` : "—",
                  },
                  {
                    label: "Wrong answer",
                    value: s.negativeMarkPerWrong
                      ? `−${s.negativeMarkPerWrong} marks`
                      : "No penalty",
                  },
                  { label: "Version", value: `v${s.version} (${s.status.toLowerCase()})` },
                  { label: "Published", value: <When value={s.publishedAt} /> },
                  { label: "Sections", value: s.subjects.length },
                  {
                    label: "Topics",
                    value: s.subjects.reduce((sum, x) => sum + x.topics.length, 0),
                  },
                ]}
              />
            </Section>
          ) : null}
          <Section
            title="Question bank"
            description="Published questions on this paper's topics, within each topic's difficulty ceiling."
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Fact label="Questions to practise" value={row.bankQuestions} />
              <Fact label="From real past papers" value={row.pyqQuestions} />
              <Fact
                label="Next exam"
                value={
                  row.nextExam
                    ? new Date(row.nextExam.startsAt).toLocaleDateString()
                    : "Not announced"
                }
                icon={<CalendarClock size={15} aria-hidden />}
              />
            </div>
            {s?.totalQuestions ? (
              <div className="mt-3">
                <p className="mb-1 text-xs text-text-muted">
                  Towards 10 full papers’ worth ({s.totalQuestions * 10} questions)
                </p>
                <Progress value={row.bankQuestions} max={s.totalQuestions * 10} />
              </div>
            ) : null}
          </Section>
          {s?.notes ? (
            <Section title="Source and notes">
              <p className="text-sm whitespace-pre-line text-text-muted">{s.notes}</p>
            </Section>
          ) : null}
        </>
      ) : null}

      {tab === "sections" ? (
        s ? (
          <>
            <p className="mb-3 text-sm text-text-muted">
              {sectionQuestions
                ? `${sectionQuestions} of ${s.totalQuestions ?? "?"} questions are assigned to sections. `
                : ""}
              Practice time follows each section’s share; topics carry a weight and the hardest
              level allowed.
            </p>
            <div className="overflow-x-auto rounded-card border border-border">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted/60 text-left text-xs tracking-wide text-text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2">Section</th>
                    <th className="px-3 py-2 text-right">Questions</th>
                    <th className="px-3 py-2 text-right">Marks</th>
                    <th className="px-3 py-2">Share of practice</th>
                    <th className="px-3 py-2">Topics</th>
                  </tr>
                </thead>
                <tbody>
                  {s.subjects.map((section) => (
                    <tr key={section.subjectId} className="border-t border-border align-top">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold">{section.titleEn ?? section.subject.nameEn}</p>
                        {section.titleEn && section.titleEn !== section.subject.nameEn ? (
                          <p className="text-xs text-text-muted">{section.subject.nameEn}</p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {section.questionCount ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {section.marks ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        {section.weightagePct !== null ? (
                          <Progress value={section.weightagePct} max={100} tone="accent" />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {section.topics.map((topic) => (
                            <span
                              key={topic.topicId}
                              title={`weight ${topic.weight} · up to ${topic.maxDifficulty.toLowerCase()}`}
                              className="rounded-full bg-surface-muted px-2 py-0.5 text-xs"
                            >
                              {topic.topic.nameEn}
                              {topic.weight !== 1 ? ` ×${topic.weight}` : ""}
                              {topic.maxDifficulty !== "HARD" ? (
                                <span className="text-text-muted">
                                  {" "}
                                  · ≤{topic.maxDifficulty.toLowerCase()}
                                </span>
                              ) : null}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-sm text-text-muted">No syllabus yet.</p>
        )
      ) : null}

      {tab === "versions" ? (
        <ul className="divide-y divide-border rounded-card border border-border">
          {versions.data?.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-text-muted">No versions yet.</li>
          ) : null}
          {versions.data?.map((version) => (
            <li key={version.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="font-semibold tabular-nums">v{version.version}</span>
              <Badge
                tone={
                  version.status === "PUBLISHED"
                    ? "good"
                    : version.status === "DRAFT"
                      ? "warn"
                      : "neutral"
                }
              >
                {version.status.toLowerCase()}
              </Badge>
              <span className="text-sm text-text-muted">
                {version._count.subjects} sections ·{" "}
                {version.publishedAt ? (
                  <>
                    published <When value={version.publishedAt} />
                  </>
                ) : (
                  <>
                    created <When value={version.createdAt} />
                  </>
                )}
              </span>
              <Link
                href={`/syllabus/edit?paper=${row.paperId}&version=${version.id}`}
                className={cx(
                  "ml-auto inline-flex items-center gap-1 text-sm font-semibold text-accent",
                )}
              >
                Open <ExternalLink size={13} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Modal>
  );
}

function Fact({
  label,
  value,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="flex items-center gap-1 text-xs text-text-muted">
        {icon}
        {label}
      </p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
    </div>
  );
}
