"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { typography } from "@examprep/ui-tokens";
import { Check, X } from "lucide-react";
import { useState } from "react";

import { cx } from "./ui";

type Language = "as" | "en" | "both";
type Theme = "light" | "dark" | "sepia";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/**
 * Renders a question the way the student app will: reading-first typography from the design
 * tokens, full-width option cards, the answer and explanation after answering. Reviewers check
 * readability in Assamese and English, at different font sizes and in each reading theme.
 */
export function QuestionPreview({ payload }: { payload: QuestionDraftPayload }) {
  const [language, setLanguage] = useState<Language>(payload.translations.as ? "as" : "en");
  const [theme, setTheme] = useState<Theme>("light");
  const [scale, setScale] = useState(1);
  const [answered, setAnswered] = useState(true);

  const shown = (language === "both" ? ["as", "en"] : [language]).filter(
    (lang): lang is "as" | "en" => Boolean(payload.translations[lang as "as" | "en"]),
  );
  const primary = payload.translations[shown[0] ?? "en"]!;
  const stemSize = typography.questionStem.size * scale;
  const optionSize = typography.option.size * scale;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <Segmented
          label="Language"
          value={language}
          onChange={setLanguage}
          options={[
            { value: "as", label: "অসমীয়া", disabled: !payload.translations.as },
            { value: "en", label: "English" },
            { value: "both", label: "Both", disabled: !payload.translations.as },
          ]}
        />
        <Segmented
          label="Theme"
          value={theme}
          onChange={setTheme}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "sepia", label: "Sepia" },
          ]}
        />
        <div className="flex items-center gap-1" aria-label="Text size">
          <button
            type="button"
            className="rounded-md border border-border px-2 py-1 font-semibold"
            onClick={() => setScale((s) => Math.max(0.8, +(s - 0.1).toFixed(1)))}
          >
            A−
          </button>
          <span className="w-9 text-center tabular-nums text-text-muted">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="rounded-md border border-border px-2 py-1 font-semibold"
            onClick={() => setScale((s) => Math.min(2, +(s + 0.1).toFixed(1)))}
          >
            A+
          </button>
        </div>
        <label className="ml-auto flex items-center gap-1.5 text-text-muted">
          <input
            type="checkbox"
            checked={answered}
            onChange={(event) => setAnswered(event.target.checked)}
          />
          Show answer
        </label>
      </div>

      {/* Phone frame. data-theme switches the token palette for this subtree only. */}
      <div
        data-theme={theme}
        className="mx-auto w-full max-w-[380px] rounded-[2rem] border-[6px] border-text/80 bg-background shadow-xl"
      >
        <div
          className="h-[640px] overflow-y-auto rounded-[1.6rem] bg-background px-4 pt-5 pb-8 text-text"
          style={{ colorScheme: theme === "dark" ? "dark" : "light" }}
        >
          <div className="mb-3 flex items-center gap-2 text-xs text-text-muted">
            <span className="font-semibold">Q 1/10</span>
            <span className="rounded-full bg-surface-muted px-2 py-0.5">
              {payload.topicPaths[0]?.split("/").at(-1)}
            </span>
            <span className="ml-auto">{payload.difficulty.toLowerCase()}</span>
          </div>

          {shown.map((lang, index) => {
            const t = payload.translations[lang]!;
            return (
              <p
                key={lang}
                lang={lang === "as" ? "as" : "en"}
                className={cx(
                  "font-medium whitespace-pre-line",
                  lang === "as" && "font-assamese",
                  index > 0 && "mt-2 text-text-muted",
                )}
                style={{ fontSize: index > 0 ? stemSize * 0.9 : stemSize, lineHeight: 1.6 }}
              >
                {t.stem}
              </p>
            );
          })}

          <ol className="mt-5 space-y-2.5">
            {primary.options.map((option, index) => {
              const correct = answered && index === payload.correctOption;
              const secondary = shown[1]
                ? payload.translations[shown[1]]?.options[index]
                : undefined;
              return (
                <li
                  key={index}
                  className={cx(
                    "flex min-h-14 items-start gap-3 rounded-2xl border bg-surface px-3.5 py-3",
                    correct ? "border-correct bg-correct-surface" : "border-border",
                  )}
                >
                  <span
                    className={cx(
                      "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold",
                      correct ? "bg-correct text-surface" : "bg-surface-muted text-text-muted",
                    )}
                    aria-hidden
                  >
                    {correct ? <Check size={15} /> : LETTERS[index]}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cx("block", shown[0] === "as" && "font-assamese")}
                      style={{ fontSize: optionSize, lineHeight: 1.5 }}
                    >
                      {option}
                    </span>
                    {secondary ? (
                      <span
                        className="mt-0.5 block text-text-muted"
                        style={{ fontSize: optionSize * 0.85 }}
                      >
                        {secondary}
                      </span>
                    ) : null}
                  </span>
                  {correct ? <span className="sr-only">correct answer</span> : null}
                </li>
              );
            })}
          </ol>

          {answered ? (
            <div className="mt-5 rounded-2xl bg-surface-muted p-4">
              <p className="mb-1.5 text-xs font-semibold tracking-wide text-text-muted uppercase">
                Explanation
              </p>
              {shown.map((lang) => {
                const explanation = payload.translations[lang]?.explanation;
                return explanation ? (
                  <p
                    key={lang}
                    lang={lang}
                    className={cx(
                      "mb-2 whitespace-pre-line last:mb-0",
                      lang === "as" && "font-assamese",
                    )}
                    style={{ fontSize: typography.explanation.size * scale, lineHeight: 1.6 }}
                  >
                    {explanation}
                  </p>
                ) : (
                  <p
                    key={lang}
                    className="mb-2 flex items-center gap-1.5 text-sm text-caution last:mb-0"
                  >
                    <X size={14} aria-hidden /> No {lang === "as" ? "Assamese" : "English"}{" "}
                    explanation
                  </p>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
}) {
  return (
    <div className="flex rounded-lg bg-surface-muted p-0.5" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
          className={cx(
            "rounded-md px-2.5 py-1 font-medium disabled:opacity-40",
            value === option.value ? "bg-surface shadow-sm" : "text-text-muted",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
