"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { Details, Section, StatStrip, Tabs, useNow } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, ErrorNote, Input, PageHeader, Toggle, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { Exam, ExamCycle } from "@/lib/types";

const FINISHED = new Set(["COMPLETED", "CANCELLED"]);
const words = (value: string) => value.replaceAll("_", " ").toLowerCase();

/** The cycle students see: the newest one still running, else the newest. */
const currentCycle = (exam: Exam): ExamCycle | undefined =>
  exam.cycles.find((cycle) => !FINISHED.has(cycle.status)) ?? exam.cycles[0];

const nextDate = (exam: Exam) => {
  const now = Date.now();
  return exam.cycles
    .filter((cycle) => !FINISHED.has(cycle.status))
    .flatMap((cycle) => cycle.events)
    .filter((event) => Date.parse(event.startsAt) > now)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
};

const col = columnHelper<Exam>();

export default function ExamsPage() {
  const queryClient = useQueryClient();
  const exams = useQuery({ queryKey: ["exams"], queryFn: () => api<Exam[]>("/exams") });
  const save = useMutation({
    mutationFn: ({
      kind,
      id,
      body,
    }: {
      kind: "exams" | "papers";
      id: string;
      body: Record<string, unknown>;
    }) => api(`/${kind}/${id}`, { method: "PATCH", body }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["exams"] }),
        queryClient.invalidateQueries({ queryKey: ["syllabus-overview"] }),
      ]),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const rows = exams.data ?? [];
  const selected = rows.find((exam) => exam.id === openId) ?? null;

  const open = rows.filter((exam) => {
    const cycle = currentCycle(exam);
    return cycle && !FINISHED.has(cycle.status);
  });

  const columns = useMemo<DataTableColumn<Exam>[]>(
    () => [
      col.accessor("nameEn", {
        header: "Exam",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-40">
            <p className="font-semibold">{row.original.nameEn}</p>
            <p className="text-xs text-text-muted">{row.original.code}</p>
          </div>
        ),
      }),
      col.accessor((exam) => exam.body.code, {
        id: "body",
        header: "Board",
        meta: { filter: "select" },
      }),
      col.accessor((exam) => words(exam.category), {
        id: "category",
        header: "Category",
        meta: { filter: "select" },
        cell: ({ getValue }) => <span className="capitalize">{getValue()}</span>,
      }),
      col.accessor((exam) => (exam.isActive ? "On" : "Off"), {
        id: "students",
        header: "Students",
        meta: { filter: "select" },
        cell: ({ row }) => (
          <Toggle
            checked={row.original.isActive}
            label={`${row.original.nameEn} on for students`}
            onChange={(isActive) =>
              save.mutate({ kind: "exams", id: row.original.id, body: { isActive } })
            }
          />
        ),
      }),
      col.accessor((exam) => exam.papers.filter((p) => p.isActive).length, {
        id: "papers",
        header: "Papers on",
        meta: { align: "end" },
        cell: ({ row }) =>
          `${row.original.papers.filter((p) => p.isActive).length} of ${row.original.papers.length}`,
      }),
      col.accessor((exam) => currentCycle(exam)?.label ?? null, {
        id: "cycle",
        header: "Recruitment",
        cell: ({ row }) => {
          const cycle = currentCycle(row.original);
          return cycle ? (
            <div>
              <p>{cycle.label}</p>
              <Badge tone={FINISHED.has(cycle.status) ? "neutral" : "accent"}>
                {words(cycle.status)}
              </Badge>
            </div>
          ) : (
            <span className="text-text-muted">None recorded</span>
          );
        },
      }),
      col.accessor((exam) => currentCycle(exam)?.vacancies ?? null, {
        id: "vacancies",
        header: "Posts",
        meta: { align: "end" },
        cell: ({ getValue }) => getValue()?.toLocaleString() ?? "—",
      }),
      col.accessor((exam) => nextDate(exam)?.startsAt ?? null, {
        id: "next",
        header: "Next date",
        sortFn: "datetime",
        cell: ({ row }) => {
          const next = nextDate(row.original);
          return next ? (
            <div>
              <p className="whitespace-nowrap">{new Date(next.startsAt).toLocaleDateString()}</p>
              <p className="text-xs text-text-muted">{next.titleEn ?? words(next.type)}</p>
            </div>
          ) : (
            <span className="text-text-muted">—</span>
          );
        },
      }),
      col.accessor((exam) => (exam.nameAs ? "Yes" : "Missing"), {
        id: "assamese",
        header: "Assamese name",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.nameAs ? (
            <span lang="as" className="font-assamese">
              {row.original.nameAs}
            </span>
          ) : (
            <Badge tone="warn">missing</Badge>
          ),
      }),
    ],
    // `save` is stable enough for cell handlers; columns don't need to rebuild on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <>
      <PageHeader
        title="Exams"
        description="Every exam, its papers and recruitment rounds. Students only see exams and papers that are switched on; open an exam to manage its papers and see its dates."
      />
      <StatStrip
        items={[
          {
            label: "Exams",
            value: rows.length,
            hint: `${rows.reduce((n, e) => n + e.papers.length, 0)} papers`,
          },
          {
            label: "On for students",
            value: rows.filter((e) => e.isActive).length,
            hint: `${rows.reduce((n, e) => n + e.papers.filter((p) => p.isActive && e.isActive).length, 0)} papers on`,
            tone: "good",
          },
          {
            label: "Recruitment open",
            value: open.length,
            hint: "a round in progress",
            tone: open.length ? "accent" : undefined,
            active: onlyOpen,
            onClick: () => setOnlyOpen(!onlyOpen),
          },
          {
            label: "Assamese names missing",
            value: rows.filter((e) => !e.nameAs).length,
            hint: "shown in English instead",
            tone: rows.some((e) => !e.nameAs) ? "warn" : undefined,
          },
        ]}
      />
      <ErrorNote error={save.error} />
      <DataTable
        tableId="exams"
        columns={columns}
        data={onlyOpen ? open : rows}
        getRowId={(exam) => exam.id}
        onRowClick={(exam) => setOpenId(exam.id)}
        rowLabel={(exam) => exam.nameEn}
        searchPlaceholder="Search exams"
        isLoading={exams.isLoading}
        error={exams.error}
        onRetry={() => void exams.refetch()}
        exportName="exams"
        rowClassName={(exam) => (exam.isActive ? undefined : "text-text-muted")}
      />
      {selected ? (
        <ExamModal
          exam={selected}
          onClose={() => setOpenId(null)}
          onSave={(kind, id, body) => save.mutate({ kind, id, body })}
          error={save.error}
        />
      ) : null}
    </>
  );
}

type ExamTab = "papers" | "cycles";

function ExamModal({
  exam,
  onClose,
  onSave,
  error,
}: {
  exam: Exam;
  onClose: () => void;
  onSave: (kind: "exams" | "papers", id: string, body: Record<string, unknown>) => void;
  error: unknown;
}) {
  const [tab, setTab] = useState<ExamTab>("papers");
  return (
    <Modal
      size="xl"
      title={exam.nameEn}
      subtitle={`${exam.body.nameEn} · ${words(exam.category)} · ${exam.code}`}
      badges={exam.isActive ? <Badge tone="good">On for students</Badge> : <Badge>Off</Badge>}
      onClose={onClose}
      footer={
        <div className="mr-auto flex items-center gap-3 text-sm font-semibold">
          <Toggle
            checked={exam.isActive}
            label={`${exam.nameEn} on for students`}
            onChange={(isActive) => onSave("exams", exam.id, { isActive })}
          />
          <span>{exam.isActive ? "On for students" : "Hidden from students"}</span>
        </div>
      }
    >
      <ErrorNote error={error} />
      <Section title="Names">
        <Details
          columns={2}
          items={[
            { label: "English", value: exam.nameEn },
            {
              label: "Assamese",
              value: (
                <AssameseName
                  value={exam.nameAs}
                  onSave={(nameAs) => onSave("exams", exam.id, { nameAs })}
                />
              ),
            },
          ]}
        />
      </Section>
      <Tabs<ExamTab>
        label="Exam details"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "papers", label: "Papers", count: exam.papers.length },
          { id: "cycles", label: "Recruitment rounds", count: exam.cycles.length },
        ]}
      />
      {tab === "papers" ? (
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-muted/60 text-left text-xs tracking-wide text-text-muted uppercase">
              <tr>
                <th className="px-3 py-2">Paper</th>
                <th className="px-3 py-2">Qualification</th>
                <th className="px-3 py-2">Assamese name</th>
                <th className="px-3 py-2">Students</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {exam.papers.map((paper) => (
                <tr key={paper.id} className="border-t border-border">
                  <td className="px-3 py-2.5 font-semibold">{paper.nameEn}</td>
                  <td className="px-3 py-2.5 capitalize">
                    {paper.qualificationLevel ? words(paper.qualificationLevel) : "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <AssameseName
                      value={paper.nameAs}
                      onSave={(nameAs) => onSave("papers", paper.id, { nameAs })}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <Toggle
                      checked={paper.isActive}
                      label={`${paper.nameEn} on for students`}
                      onChange={(isActive) => onSave("papers", paper.id, { isActive })}
                    />
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <Link
                      href={`/syllabus/edit?paper=${paper.id}`}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-accent"
                    >
                      Syllabus <ExternalLink size={13} aria-hidden />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {tab === "cycles" ? (
        exam.cycles.length === 0 ? (
          <p className="text-sm text-text-muted">
            No recruitment rounds recorded. The engine proposes them from official notices (Exam
            date updates).
          </p>
        ) : (
          <div className="space-y-4">
            {exam.cycles.map((cycle) => (
              <CycleTimeline key={cycle.id} cycle={cycle} papers={exam.papers} />
            ))}
          </div>
        )
      ) : null}
    </Modal>
  );
}

function CycleTimeline({ cycle, papers }: { cycle: ExamCycle; papers: Exam["papers"] }) {
  const now = useNow();
  const paperName = (id: string | null) => papers.find((p) => p.id === id)?.nameEn;
  return (
    <div className="rounded-card border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold">{cycle.label}</p>
        <Badge tone={FINISHED.has(cycle.status) ? "neutral" : "accent"}>
          {words(cycle.status)}
        </Badge>
        {cycle.vacancies ? (
          <span className="text-sm text-text-muted">{cycle.vacancies.toLocaleString()} posts</span>
        ) : null}
        <span className="ml-auto flex gap-3 text-sm">
          {cycle.notificationUrl ? (
            <a
              href={cycle.notificationUrl}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-accent"
            >
              Notification
            </a>
          ) : null}
          {cycle.officialUrl ? (
            <a
              href={cycle.officialUrl}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-accent"
            >
              Official site
            </a>
          ) : null}
        </span>
      </div>
      {cycle.notesEn ? <p className="mt-1 text-sm text-text-muted">{cycle.notesEn}</p> : null}
      {cycle.events.length ? (
        <ol className="mt-3 border-l-2 border-border pl-4">
          {cycle.events.map((event) => {
            const past = Date.parse(event.startsAt) < now;
            return (
              <li key={event.id} className="relative pb-3 last:pb-0">
                <span
                  className={cx(
                    "absolute top-1.5 -left-[21px] size-2.5 rounded-full",
                    past ? "bg-border" : "bg-accent",
                  )}
                  aria-hidden
                />
                <p className={cx("text-sm", past && "text-text-muted")}>
                  <span className="font-semibold tabular-nums">
                    {new Date(event.startsAt).toLocaleDateString()}
                  </span>{" "}
                  · {event.titleEn ?? words(event.type)}
                  {paperName(event.examPaperId) ? ` (${paperName(event.examPaperId)})` : ""}
                  {event.isTentative ? " · tentative" : ""}
                </p>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="mt-2 text-sm text-text-muted">No dates yet.</p>
      )}
    </div>
  );
}

function AssameseName({
  value,
  onSave,
}: {
  value: string | null;
  onSave: (value: string | null) => void;
}) {
  return (
    <Input
      key={value ?? ""}
      defaultValue={value ?? ""}
      placeholder="অসমীয়া নাম"
      lang="as"
      aria-label="Assamese name"
      className="w-56 font-assamese"
      onBlur={(event) => {
        const next = event.target.value.trim() || null;
        if (next !== value) onSave(next);
      }}
    />
  );
}
