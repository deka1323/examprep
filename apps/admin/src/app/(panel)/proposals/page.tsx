"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";

import { DataTable, columnHelper, type DataTableColumn } from "@/components/data-table";
import { StatStrip, When } from "@/components/display";
import { Modal } from "@/components/modal";
import { Badge, Button, ErrorNote, Input, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import type { CycleProposal, Proposal, ProposedEvent } from "@/lib/types";

const EVENT_LABELS: Record<string, string> = {
  NOTIFICATION: "Notification",
  APPLICATION_START: "Applications open",
  APPLICATION_END: "Applications close",
  FEE_PAYMENT_END: "Fee payment ends",
  CORRECTION_WINDOW: "Correction window",
  ADMIT_CARD: "Admit card",
  PHYSICAL_TEST: "Physical test",
  EXAM: "Exam",
  ANSWER_KEY: "Answer key",
  RESULT: "Result",
  DOCUMENT_VERIFICATION: "Document verification",
  OTHER: "Other",
};

/** Proposals carry IST dates ("2027-01-20T00:00:00+05:30"); the date part is the IST day. */
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");
const fromDay = (value: string) => `${value}T00:00:00+05:30`;
const eventKey = (e: ProposedEvent) => `${e.type}:${e.paperCode ?? ""}`;

/** How many dates or fields the proposal adds or changes against what students see now. */
function changeCount(p: Proposal) {
  const now = new Map((p.current?.events ?? []).map((e) => [eventKey(e), e]));
  let n = 0;
  if (p.current?.status !== p.proposed.status) n += 1;
  if ((p.current?.vacancies ?? null) !== (p.proposed.vacancies ?? null)) n += 1;
  for (const e of p.proposed.events) {
    const was = now.get(eventKey(e));
    if (
      !was ||
      day(was.startsAt) !== day(e.startsAt) ||
      day(was.endsAt) !== day(e.endsAt) ||
      was.isTentative !== e.isTentative
    )
      n += 1;
  }
  return n;
}
const sureness = (c: number) => (c >= 0.8 ? "Sure" : c >= 0.5 ? "Fairly sure" : "Unsure");
const SURE_TONE = { Sure: "good", "Fairly sure": "warn", Unsure: "bad" } as const;
/** The next dated event in the proposal, so the most urgent updates can go first. */
const nextDate = (p: Proposal) =>
  p.proposed.events
    .map((e) => day(e.startsAt))
    .filter(Boolean)
    .sort()[0] ?? "";

const col = columnHelper<Proposal>();

export default function ProposalsPage() {
  const proposals = useQuery({
    queryKey: ["proposals"],
    queryFn: () => api<Proposal[]>("/proposals"),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => proposals.data ?? [], [proposals.data]);
  const selected = rows.find((p) => p.id === openId) ?? null;

  const columns = useMemo<DataTableColumn<Proposal>[]>(
    () => [
      col.accessor((p) => p.proposed.label, {
        id: "cycle",
        header: "Exam cycle",
        meta: { alwaysVisible: true },
        cell: ({ row }) => (
          <div className="min-w-48">
            <p className="font-semibold">{row.original.proposed.label}</p>
            <p className="line-clamp-2 text-xs text-text-muted">{row.original.summary}</p>
          </div>
        ),
      }),
      col.accessor((p) => p.proposed.examCode, {
        id: "exam",
        header: "Exam",
        meta: { filter: "select" },
      }),
      col.accessor((p) => (p.current ? "Changes a live cycle" : "New cycle"), {
        id: "kind",
        header: "Kind",
        meta: { filter: "select" },
        cell: ({ row }) =>
          row.original.current ? (
            <Badge tone="warn">changes a live cycle</Badge>
          ) : (
            <Badge>new cycle</Badge>
          ),
      }),
      col.accessor(changeCount, { id: "changes", header: "Changes", meta: { align: "end" } }),
      col.accessor(nextDate, {
        id: "next",
        header: "Earliest date",
        cell: ({ getValue }) => getValue() || "—",
      }),
      col.accessor((p) => sureness(p.confidence), {
        id: "sure",
        header: "Engine",
        meta: { filter: "select" },
        sortFn: (a, b) => a.original.confidence - b.original.confidence,
        cell: ({ row }) => (
          <Badge tone={SURE_TONE[sureness(row.original.confidence)]}>
            {Math.round(row.original.confidence * 100)}% sure
          </Badge>
        ),
      }),
      col.accessor((p) => p.sourceDocument?.source?.name ?? "—", {
        id: "source",
        header: "Source",
        meta: { filter: "select" },
      }),
      col.accessor("createdAt", {
        header: "Received",
        sortFn: "datetime",
        cell: ({ getValue }) => <When value={getValue()} />,
      }),
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Exam date updates"
        description="What the engine read in new notices, shown against what students currently see. Open one, check the source, correct anything, then approve: dates go live as verified by you."
      />
      <StatStrip
        items={[
          {
            label: "Waiting",
            value: rows.length,
            hint: "updates to check",
            tone: rows.length ? "warn" : "good",
          },
          {
            label: "New cycles",
            value: rows.filter((p) => !p.current).length,
            hint: "not shown to students yet",
          },
          {
            label: "Changes to live cycles",
            value: rows.filter((p) => p.current).length,
            hint: "students see the old dates",
            tone: rows.some((p) => p.current) ? "warn" : undefined,
          },
          {
            label: "Low confidence",
            value: rows.filter((p) => p.confidence < 0.5).length,
            hint: "read the notice closely",
            tone: rows.some((p) => p.confidence < 0.5) ? "bad" : undefined,
          },
        ]}
      />
      <DataTable
        tableId="proposals"
        columns={columns}
        data={rows}
        getRowId={(p) => p.id}
        onRowClick={(p) => setOpenId(p.id)}
        rowLabel={(p) => `${p.proposed.label} update`}
        initialSorting={[{ id: "next", desc: false }]}
        searchPlaceholder="Search updates"
        isLoading={proposals.isLoading}
        error={proposals.error}
        onRetry={() => void proposals.refetch()}
        empty={{
          title: "No updates waiting",
          description: "New notices from official sources appear here after each engine run.",
        }}
      />
      {selected ? (
        <ProposalModal key={selected.id} proposal={selected} onClose={() => setOpenId(null)} />
      ) : null}
    </>
  );
}

function ProposalModal({ proposal, onClose }: { proposal: Proposal; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<CycleProposal>(() => structuredClone(proposal.proposed));
  const [rejecting, setRejecting] = useState(false);
  const edited = JSON.stringify(draft) !== JSON.stringify(proposal.proposed);
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["proposals"] });
    onClose();
  };
  const approve = useMutation({
    mutationFn: () =>
      api(`/proposals/${proposal.id}/approve`, {
        method: "POST",
        body: edited ? { proposed: draft } : {},
      }),
    onSuccess: done,
  });
  const reject = useMutation({
    mutationFn: (reason: string) =>
      api(`/proposals/${proposal.id}/reject`, { method: "POST", body: { reason } }),
    onSuccess: done,
  });

  const current = new Map((proposal.current?.events ?? []).map((e) => [eventKey(e), e]));
  const updateEvent = (index: number, change: Partial<ProposedEvent>) =>
    setDraft((d) => ({
      ...d,
      events: d.events.map((e, i) => (i === index ? { ...e, ...change } : e)),
    }));

  return (
    <Modal
      size="xl"
      title={draft.label}
      subtitle={`${draft.examCode} · ${proposal.summary}`}
      badges={
        <>
          <Badge tone={proposal.current ? "warn" : "neutral"}>
            {proposal.current ? "changes a live cycle" : "new cycle"}
          </Badge>
          <Badge tone={SURE_TONE[sureness(proposal.confidence)]}>
            {Math.round(proposal.confidence * 100)}% sure
          </Badge>
        </>
      }
      onClose={onClose}
      footer={
        <>
          <ErrorNote error={approve.error ?? reject.error} />
          <Button variant="primary" disabled={approve.isPending} onClick={() => approve.mutate()}>
            {edited ? "Approve with my corrections" : "Approve"}
          </Button>
          {rejecting ? (
            <form
              className="flex flex-1 gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                reject.mutate(String(new FormData(event.currentTarget).get("reason") ?? ""));
              }}
            >
              <Input
                name="reason"
                autoFocus
                required
                minLength={3}
                placeholder="Why? (old notice, wrong exam, misread date…)"
              />
              <Button type="submit" variant="danger" disabled={reject.isPending}>
                Reject
              </Button>
              <Button variant="ghost" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <Button variant="danger" onClick={() => setRejecting(true)}>
              Reject
            </Button>
          )}
          {edited ? (
            <Button variant="ghost" onClick={() => setDraft(structuredClone(proposal.proposed))}>
              Undo corrections
            </Button>
          ) : null}
        </>
      }
    >
      {proposal.sourceDocument ? (
        <a
          href={proposal.sourceDocument.url}
          target="_blank"
          rel="noreferrer noopener"
          className="mb-3 inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
        >
          <ExternalLink size={14} aria-hidden />
          {proposal.sourceDocument.title || proposal.sourceDocument.url}
          <span className="text-text-muted">
            ({proposal.sourceDocument.source?.name}, {proposal.sourceDocument.kind})
          </span>
        </a>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs tracking-wide text-text-muted uppercase">
            <tr>
              <th className="py-1.5 pr-3">Field</th>
              <th className="py-1.5 pr-3">Now</th>
              <th className="py-1.5 pr-3">Proposed</th>
              <th className="py-1.5">Tentative</th>
            </tr>
          </thead>
          <tbody>
            <Row label="Status" now={proposal.current?.status} proposed={draft.status} />
            <tr className="border-t border-border">
              <td className="py-2 pr-3 font-medium">Vacancies</td>
              <td className="py-2 pr-3 text-text-muted">{proposal.current?.vacancies ?? "—"}</td>
              <td className="py-2 pr-3">
                <Input
                  type="number"
                  min={0}
                  className={cx(
                    "w-32",
                    proposal.current?.vacancies !== draft.vacancies && "border-caution",
                  )}
                  value={draft.vacancies ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      vacancies: event.target.value === "" ? null : Number(event.target.value),
                    })
                  }
                />
              </td>
              <td />
            </tr>
            {draft.events.map((event, index) => {
              const was = current.get(eventKey(event));
              const changed =
                !was ||
                day(was.startsAt) !== day(event.startsAt) ||
                day(was.endsAt) !== day(event.endsAt) ||
                was.isTentative !== event.isTentative;
              return (
                <tr key={eventKey(event)} className="border-t border-border">
                  <td className="py-2 pr-3 font-medium">
                    {EVENT_LABELS[event.type] ?? event.type}
                    {event.paperCode ? (
                      <span className="ml-1 text-xs text-text-muted">({event.paperCode})</span>
                    ) : null}
                    {event.titleEn ? (
                      <span className="block text-xs font-normal text-text-muted">
                        {event.titleEn}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 text-text-muted">
                    {was
                      ? `${day(was.startsAt)}${was.endsAt ? ` → ${day(was.endsAt)}` : ""}${was.isTentative ? " (tentative)" : ""}`
                      : "—"}
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="date"
                        className={cx("w-40", changed && "border-caution")}
                        value={day(event.startsAt)}
                        onChange={(e) =>
                          e.target.value &&
                          updateEvent(index, { startsAt: fromDay(e.target.value) })
                        }
                        aria-label={`${EVENT_LABELS[event.type]} date`}
                      />
                      {event.endsAt !== null || event.type === "CORRECTION_WINDOW" ? (
                        <>
                          <span className="text-text-muted">→</span>
                          <Input
                            type="date"
                            className="w-40"
                            value={day(event.endsAt)}
                            onChange={(e) =>
                              updateEvent(index, {
                                endsAt: e.target.value ? fromDay(e.target.value) : null,
                              })
                            }
                            aria-label={`${EVENT_LABELS[event.type]} end date`}
                          />
                        </>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2">
                    <input
                      type="checkbox"
                      checked={event.isTentative}
                      onChange={(e) => updateEvent(index, { isTentative: e.target.checked })}
                      aria-label="Tentative"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-xs text-text-muted">
        Changed values are outlined. Dates are India time.
      </p>
    </Modal>
  );
}

function Row({
  label,
  now,
  proposed,
}: {
  label: string;
  now: string | null | undefined;
  proposed: string;
}) {
  return (
    <tr className="border-t border-border">
      <td className="py-2 pr-3 font-medium">{label}</td>
      <td className="py-2 pr-3 text-text-muted">{now ?? "—"}</td>
      <td className={cx("py-2 pr-3", now !== proposed && "font-semibold text-caution")}>
        {proposed.replaceAll("_", " ").toLowerCase()}
      </td>
      <td />
    </tr>
  );
}
