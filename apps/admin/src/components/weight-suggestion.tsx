"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { Fragment, useState } from "react";

import { Badge, Button, Card, ErrorNote } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { SubjectSuggestion, TopicSuggestion, WeightSuggestion } from "@/lib/types";

const pct = (share: number) => `${(share * 100).toFixed(1)}%`;

/**
 * "Suggest weights from past papers": compares a syllabus with the official previous-year papers
 * imported for its paper, and saves the suggested weights as a draft for a person to publish.
 */
export function WeightSuggestionPanel({
  syllabusId,
  isDraft,
  dirty,
  onSaved,
}: {
  syllabusId: string;
  isDraft: boolean;
  /** Unsaved edits on this draft: saving the suggestion would overwrite them. */
  dirty: boolean;
  onSaved: (draftId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [suggestCounts, setSuggestCounts] = useState(true);
  const suggestion = useQuery({
    queryKey: ["syllabus-suggestion", syllabusId, suggestCounts],
    queryFn: () =>
      api<WeightSuggestion>(`/syllabi/${syllabusId}/suggestion?counts=${suggestCounts ? 1 : 0}`),
    enabled: open,
  });
  const apply = useMutation({
    mutationFn: () =>
      api<{ id: string; version: number }>(`/syllabi/${syllabusId}/suggestion/apply`, {
        method: "POST",
        body: { suggestCounts },
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ["syllabi"] });
      await queryClient.invalidateQueries({ queryKey: ["syllabus", saved.id] });
      await queryClient.invalidateQueries({ queryKey: ["syllabus-suggestion"] });
      onSaved(saved.id);
    },
  });
  const existingDraft =
    apply.error instanceof ApiError
      ? (apply.error.body as { draftId?: string }).draftId
      : undefined;

  const data = suggestion.data;
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-semibold">
            <Sparkles size={16} aria-hidden /> Suggest weights from past papers
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Counts the official previous-year questions imported for this paper, topic by topic.
            Newer papers count more, and a small sample is blended with the current weights, so one
            paper nudges the syllabus instead of rewriting it. Nothing changes for students until a
            person publishes the draft.
          </p>
        </div>
        {!open ? <Button onClick={() => setOpen(true)}>Compare with past papers</Button> : null}
      </div>
      {open ? <ErrorNote error={suggestion.error} /> : null}
      {open && suggestion.isPending ? <p className="text-sm text-text-muted">Counting…</p> : null}

      {data && data.counted === 0 ? (
        <p className="rounded-lg bg-surface-muted p-3 text-sm">
          No imported previous-year question falls in this syllabus yet
          {data.unclassified ? ` (${data.unclassified} have no topic)` : ""}. Import the papers on{" "}
          <Link className="underline" href="/pyq">
            Previous-year papers
          </Link>{" "}
          and the{" "}
          <Link className="underline" href="/references">
            Reference library
          </Link>
          , then come back.
        </p>
      ) : null}

      {data && data.counted > 0 ? (
        <>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Papers (weight)</dt>
              <dd>
                {data.years.map((y) => `${y.year}: ${y.questions} q (${y.weightPct}%)`).join(" · ")}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Counted</dt>
              <dd>{data.counted} questions</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Not counted</dt>
              <dd>
                {data.unclassified} without a topic ·{" "}
                {data.outside.reduce((sum, o) => sum + o.count, 0)} outside the syllabus
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            {data.countsMode === "official" ? (
              <Badge tone="neutral">Question counts kept: this syllabus has official counts</Badge>
            ) : (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={suggestCounts}
                  onChange={(e) => setSuggestCounts(e.target.checked)}
                />
                Also suggest question counts per subject (none are set)
              </label>
            )}
            {data.significantChanges > 0 ? (
              <Badge tone="warn">
                {data.significantChanges} change{data.significantChanges === 1 ? "" : "s"} worth a
                new version
              </Badge>
            ) : (
              <Badge tone="good">Close to the current weights: no new version needed</Badge>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs tracking-wide text-text-muted uppercase">
                <tr>
                  <th className="px-3 py-2">Subject / topic</th>
                  {data.years.map((y) => (
                    <th key={y.year} className="px-3 py-2 text-right">
                      {y.year}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right">Now</th>
                  <th className="px-3 py-2 text-right">Suggested</th>
                </tr>
              </thead>
              <tbody>
                {data.subjects.map((subject) => (
                  <Fragment key={subject.subjectId}>
                    <SubjectRow subject={subject} years={data.years} />
                    {subject.topics.map((topic) => (
                      <TopicRow key={topic.topicId} topic={topic} years={data.years} />
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-text-muted">
            Topic values are shares of their subject. Flagged rows moved by 3 points or more (or 2
            questions); every topic keeps at least 2%, so one the papers skipped can still come up.
          </p>

          {data.outside.length ? (
            <div className="text-sm">
              <p className="font-medium">Asked in the papers but outside this syllabus</p>
              <p className="text-xs text-text-muted">
                Not counted. If the exam really covers them, add the topic in the draft.
              </p>
              <ul className="mt-1 list-disc pl-5">
                {data.outside.map((item) => (
                  <li key={item.path ?? item.topicName}>
                    {item.subjectName} → {item.topicName}: {item.count}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              disabled={apply.isPending || (isDraft && dirty)}
              title={isDraft && dirty ? "Save the subjects first" : undefined}
              onClick={() => apply.mutate()}
            >
              {isDraft ? "Apply to this draft" : "Save as a new draft"}
            </Button>
            <span className="text-xs text-text-muted">
              {isDraft
                ? "Rewrites this draft's weights; check them, then publish."
                : "The live version stays as it is until the draft is published."}
            </span>
          </div>
          {existingDraft ? (
            <p className="text-sm text-caution">
              A draft already exists.{" "}
              <button type="button" className="underline" onClick={() => onSaved(existingDraft)}>
                Open it
              </button>{" "}
              and apply the suggestion there.
            </p>
          ) : (
            <ErrorNote error={apply.error} />
          )}
        </>
      ) : null}
    </Card>
  );
}

function Change({ from, to, significant }: { from: string; to: string; significant: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 ${significant ? "font-semibold text-caution" : ""}`}
    >
      {to}
      {from !== to ? <span className="sr-only">(was {from})</span> : null}
    </span>
  );
}

function SubjectRow({
  subject,
  years,
}: {
  subject: SubjectSuggestion;
  years: WeightSuggestion["years"];
}) {
  const count = (n: number | null) => (n === null ? "—" : `${n} q`);
  return (
    <tr className="border-t border-border bg-surface-muted">
      <td className="px-3 py-2 font-semibold">
        {subject.name}
        {!subject.hasData ? (
          <span className="ml-2 text-xs font-normal text-text-muted">no past questions: kept</span>
        ) : null}
      </td>
      {years.map((y) => (
        <td key={y.year} className="px-3 py-2 text-right tabular-nums">
          {subject.byYear[y.year] ?? 0}
        </td>
      ))}
      <td className="px-3 py-2 text-right tabular-nums text-text-muted">
        {count(subject.currentCount)} · {subject.currentPct ?? "—"}%
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        <span className="inline-flex items-center gap-1">
          <ArrowRight size={12} aria-hidden className="text-text-muted" />
          <Change
            from={`${count(subject.currentCount)} · ${subject.currentPct}%`}
            to={`${count(subject.suggestedCount)} · ${subject.suggestedPct}%`}
            significant={subject.significant}
          />
        </span>
      </td>
    </tr>
  );
}

function TopicRow({ topic, years }: { topic: TopicSuggestion; years: WeightSuggestion["years"] }) {
  return (
    <tr className="border-t border-border">
      <td className="px-3 py-1.5 pl-7">{topic.name}</td>
      {years.map((y) => (
        <td key={y.year} className="px-3 py-1.5 text-right tabular-nums">
          {topic.byYear[y.year] ?? 0}
        </td>
      ))}
      <td className="px-3 py-1.5 text-right tabular-nums text-text-muted">
        {pct(topic.currentShare)}
      </td>
      <td className="px-3 py-1.5 text-right tabular-nums">
        <Change
          from={pct(topic.currentShare)}
          to={pct(topic.suggestedShare)}
          significant={topic.significant}
        />
      </td>
    </tr>
  );
}
