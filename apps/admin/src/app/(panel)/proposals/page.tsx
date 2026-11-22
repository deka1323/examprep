"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { Badge, Button, Card, EmptyState, ErrorNote, Input, PageHeader, cx } from "@/components/ui";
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

export default function ProposalsPage() {
  const proposals = useQuery({
    queryKey: ["proposals"],
    queryFn: () => api<Proposal[]>("/proposals"),
  });
  return (
    <>
      <PageHeader
        title="Exam date updates"
        description="What the engine read in new notices, shown against what students currently see. Check the source, correct anything, then approve: dates go live as verified by you."
      />
      <ErrorNote error={proposals.error} />
      {proposals.data?.length === 0 ? (
        <EmptyState title="No updates waiting">
          New notices from official sources appear here after each engine run.
        </EmptyState>
      ) : null}
      <div className="space-y-4">
        {proposals.data?.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} />
        ))}
      </div>
    </>
  );
}

function ProposalCard({ proposal }: { proposal: Proposal }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<CycleProposal>(() => structuredClone(proposal.proposed));
  const [rejecting, setRejecting] = useState(false);
  const edited = JSON.stringify(draft) !== JSON.stringify(proposal.proposed);
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ["proposals"] });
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
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {draft.label} <span className="font-normal text-text-muted">· {draft.examCode}</span>
          </p>
          <p className="mt-0.5 text-sm text-text-muted">{proposal.summary}</p>
        </div>
        <Badge tone={proposal.current ? "warn" : "accent"}>
          {proposal.current ? "changes a live cycle" : "new cycle"}
        </Badge>
        <Badge
          tone={proposal.confidence >= 0.8 ? "good" : proposal.confidence >= 0.5 ? "warn" : "bad"}
        >
          {Math.round(proposal.confidence * 100)}% sure
        </Badge>
      </div>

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

      <div className="mt-4 flex flex-wrap items-center gap-2">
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
      </div>
      <ErrorNote error={approve.error ?? reject.error} />
    </Card>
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
