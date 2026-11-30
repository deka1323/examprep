"use client";

import { Printer } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { QuestionView, type ViewLanguage } from "@/components/question-view";
import { Button } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Draft, DraftStatus } from "@/lib/types";

const PAGE = 200;
const LIST_LABEL: Partial<Record<DraftStatus, string>> = {
  NEEDS_REVIEW: "To review",
  REJECTED_AUTO: "Auto-rejected",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  PENDING_CHECKS: "Pending checks",
};
const LANGUAGE_LABEL: Record<ViewLanguage, string> = {
  en: "English",
  as: "Assamese",
  both: "English and Assamese",
};

/**
 * Print-ready review list: the export behind "Export PDF". Loads every requested draft (paging
 * through the list), lays them out for A4, and opens the print dialog once fonts are ready.
 */
export default function PrintReviewPage() {
  return (
    <Suspense fallback={<p className="p-8 text-text-muted">Loading…</p>}>
      <PrintReview />
    </Suspense>
  );
}

function PrintReview() {
  const params = useSearchParams();
  const ids = params.get("ids");
  const status = (params.get("status") ?? "NEEDS_REVIEW") as DraftStatus;
  const lang = (
    ["en", "as", "both"].includes(params.get("lang") ?? "") ? params.get("lang") : "both"
  ) as ViewLanguage;
  const answers = params.get("answers") !== "0";
  const details = params.get("details") !== "0";

  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [expected, setExpected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const printed = useRef(false);

  // Paper is always light, whatever theme the panel uses.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    root.dataset.theme = "light";
    return () => {
      if (previous) root.dataset.theme = previous;
      else delete root.dataset.theme;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const all: Draft[] = [];
        if (ids) {
          const page = await api<{ items: Draft[]; total: number }>(
            `/drafts?ids=${encodeURIComponent(ids)}&limit=${PAGE}`,
          );
          all.push(...page.items);
        } else {
          for (let offset = 0; ; offset += PAGE) {
            const page = await api<{ items: Draft[]; total: number }>(
              `/drafts?status=${status}&limit=${PAGE}&offset=${offset}`,
            );
            if (cancelled) return;
            all.push(...page.items);
            setExpected(page.total);
            setLoaded(all.length);
            if (page.items.length < PAGE || all.length >= page.total) break;
          }
        }
        if (!cancelled) setDrafts(all);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.status === 401
            ? "You’re signed out. Sign in to the admin panel, then export again."
            : err instanceof Error
              ? err.message
              : String(err),
        );
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [ids, status]);

  const title = ids ? "Selected questions" : (LIST_LABEL[status] ?? status);
  const date = new Date().toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  // The PDF's default file name comes from the page title.
  useEffect(() => {
    document.title = `Review queue – ${title} – ${new Date().toLocaleDateString("en-CA")}`;
  }, [title]);

  useEffect(() => {
    if (!drafts?.length || printed.current) return;
    printed.current = true;
    void document.fonts.ready.then(() => setTimeout(() => window.print(), 200));
  }, [drafts]);

  if (error) return <p className="p-8 text-wrong">{error}</p>;
  if (!drafts) {
    return (
      <p className="p-8 text-text-muted" role="status">
        Preparing the PDF…{" "}
        {expected ? `${loaded.toLocaleString()} of ${expected.toLocaleString()} questions` : ""}
      </p>
    );
  }

  return (
    <div className="mx-auto max-w-[190mm] bg-surface px-6 py-8 text-text print:max-w-none print:p-0">
      <div className="mb-6 flex items-center gap-3 rounded-lg bg-surface-muted px-4 py-3 text-sm print:hidden">
        <span className="flex-1">
          Use your browser’s print dialog and choose <b>Save as PDF</b>.
        </span>
        <Button variant="primary" onClick={() => window.print()}>
          <Printer size={16} aria-hidden /> Print / Save as PDF
        </Button>
      </div>

      <header className="mb-6 border-b border-border pb-3">
        <p className="text-[9pt] font-semibold tracking-wide text-text-muted uppercase">
          Examprep · Review queue
        </p>
        <h1 className="text-[18pt] font-bold">{title}</h1>
        <p className="text-[9.5pt] text-text-muted">
          {drafts.length.toLocaleString()} question{drafts.length === 1 ? "" : "s"} ·{" "}
          {LANGUAGE_LABEL[lang]} · {answers ? "with answers" : "without answers"} · exported {date}
        </p>
      </header>

      {drafts.length === 0 ? <p className="text-text-muted">No questions to export.</p> : null}

      <ol className="space-y-5">
        {drafts.map((draft, index) => {
          const failed = Object.entries(draft.checks ?? {}).filter(
            ([, check]) => check.passed === false,
          );
          return (
            <li
              key={draft.id}
              className="break-inside-avoid border-b border-border pb-4 last:border-0"
            >
              <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[8.5pt] text-text-muted">
                <span className="text-[10pt] font-bold text-text">Q{index + 1}</span>
                {details ? (
                  <>
                    <span>{draft.payload.topicPaths.join(", ")}</span>
                    <span>· {draft.payload.difficulty.toLowerCase()}</span>
                    {draft.confidence !== null ? (
                      <span>· {Math.round(draft.confidence * 100)}% confident</span>
                    ) : null}
                    {draft.payload.pyq ? <span>· PYQ {draft.payload.pyq.year}</span> : null}
                    <span className="ml-auto font-mono">{draft.id.slice(-8)}</span>
                  </>
                ) : null}
              </div>
              {details && (draft.rejectReason || failed.length) ? (
                <p className="mb-1.5 text-[8.5pt] text-wrong">
                  {draft.rejectReason ??
                    `Failed: ${failed.map(([name, c]) => (c.detail ? `${name} (${c.detail})` : name)).join("; ")}`}
                </p>
              ) : null}
              <QuestionView
                payload={draft.payload}
                language={lang}
                showAnswer={answers}
                variant="print"
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
