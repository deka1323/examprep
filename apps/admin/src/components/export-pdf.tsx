"use client";

import { FileDown } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Modal } from "./modal";
import type { ViewLanguage } from "./question-view";
import { Button, cx } from "./ui";
import type { DraftStatus } from "@/lib/types";

/** Most drafts the export takes by id (the API's ids limit). */
const MAX_TICKED = 200;

/**
 * Chooses what goes into the PDF, then opens the print-ready page in a new tab, where the
 * browser's print dialog saves it as a PDF (this keeps Assamese text shaped correctly).
 */
export function ExportDialog({
  status,
  listLabel,
  total,
  ticked,
  onClose,
}: {
  status: DraftStatus;
  listLabel: string;
  total: number;
  ticked: string[];
  onClose: () => void;
}) {
  const [scope, setScope] = useState<"list" | "ticked">(ticked.length ? "ticked" : "list");
  const [language, setLanguage] = useState<ViewLanguage>("both");
  const [answers, setAnswers] = useState(true);
  const [details, setDetails] = useState(true);
  const count = scope === "ticked" ? Math.min(ticked.length, MAX_TICKED) : total;

  const open = () => {
    const params = new URLSearchParams({
      lang: language,
      answers: answers ? "1" : "0",
      details: details ? "1" : "0",
    });
    if (scope === "ticked") params.set("ids", ticked.slice(0, MAX_TICKED).join(","));
    else params.set("status", status);
    window.open(`/print/review?${params}`, "_blank", "noopener");
    onClose();
  };

  return (
    <Modal
      size="md"
      title="Export as PDF"
      subtitle="Opens a print-ready page in a new tab. Choose “Save as PDF” in the print dialog."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={open} disabled={count === 0}>
            <FileDown size={16} aria-hidden /> Export {count.toLocaleString()} question
            {count === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <Group label="Which questions">
          <Choice
            checked={scope === "list"}
            onChange={() => setScope("list")}
            title={`All ${total.toLocaleString()} in “${listLabel}”`}
            hint="Every draft in the list, not just the ones on screen"
          />
          <Choice
            checked={scope === "ticked"}
            onChange={() => setScope("ticked")}
            disabled={!ticked.length}
            title={`The ${ticked.length} you ticked`}
            hint={
              ticked.length > MAX_TICKED
                ? `The first ${MAX_TICKED}`
                : ticked.length
                  ? undefined
                  : "Tick questions in the list first"
            }
          />
        </Group>
        <Group label="Language">
          <div className="flex rounded-lg bg-surface-muted p-0.5" role="radiogroup">
            {(
              [
                ["en", "English"],
                ["as", "অসমীয়া"],
                ["both", "Both"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={language === value}
                onClick={() => setLanguage(value)}
                className={cx(
                  "flex-1 rounded-md px-3 py-1.5 font-medium",
                  language === value ? "bg-surface shadow-sm" : "text-text-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </Group>
        <Group label="Include">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={answers}
              onChange={(e) => setAnswers(e.target.checked)}
            />
            Correct answers and explanations
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={details}
              onChange={(e) => setDetails(e.target.checked)}
            />
            Review details (topic, difficulty, confidence, failed checks)
          </label>
        </Group>
      </div>
    </Modal>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}

function Choice({
  checked,
  onChange,
  title,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cx(
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
        checked ? "border-accent bg-accent-soft/40" : "border-border",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        type="radio"
        className="mt-1"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span>
        <span className="block font-medium">{title}</span>
        {hint ? <span className="block text-xs text-text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}
