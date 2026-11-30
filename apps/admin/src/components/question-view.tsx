import type { QuestionDraftPayload } from "@examprep/shared";
import { Check } from "lucide-react";

import { cx } from "./ui";

export type ViewLanguage = "en" | "as" | "both";

export const LETTERS = ["A", "B", "C", "D", "E", "F"];

/** The languages to show, in order, skipping any the draft doesn't have. */
export function shownLanguages(payload: QuestionDraftPayload, language: ViewLanguage) {
  const wanted: Array<"en" | "as"> = language === "both" ? ["en", "as"] : [language];
  const shown = wanted.filter((lang) => payload.translations[lang]);
  return shown.length ? shown : (["en"] as const);
}

/**
 * A question laid out for reading and checking: the stem large, the options as a list with the
 * correct one marked, then the explanation. The second language (if shown) sits under the first
 * in a lighter colour. `print` uses sizes and colours that work on paper.
 */
export function QuestionView({
  payload,
  language,
  showAnswer = true,
  variant = "screen",
}: {
  payload: QuestionDraftPayload;
  language: ViewLanguage;
  showAnswer?: boolean;
  variant?: "screen" | "print";
}) {
  const langs = shownLanguages(payload, language);
  const [first, second] = langs;
  const primary = payload.translations[first]!;
  const secondary = second ? payload.translations[second] : undefined;
  const print = variant === "print";
  const font = (lang: "en" | "as") => (lang === "as" ? "font-assamese" : undefined);

  return (
    <div>
      <p
        lang={first}
        className={cx(
          "font-semibold whitespace-pre-line",
          print ? "text-[13pt] leading-snug" : "text-xl leading-relaxed",
          font(first),
        )}
      >
        {primary.stem}
      </p>
      {secondary ? (
        <p
          lang={second}
          className={cx(
            "mt-1.5 whitespace-pre-line text-text-muted",
            print ? "text-[11.5pt]" : "text-lg leading-relaxed",
            font(second!),
          )}
        >
          {secondary.stem}
        </p>
      ) : null}

      <ol className={cx(print ? "mt-2.5 space-y-1" : "mt-5 space-y-2")}>
        {primary.options.map((option, index) => {
          const correct = showAnswer && index === payload.correctOption;
          const other = secondary?.options[index];
          return (
            <li
              key={index}
              className={cx(
                "flex items-start gap-3",
                print
                  ? "break-inside-avoid"
                  : "rounded-xl border px-4 py-3 " +
                      (correct ? "border-correct bg-correct-surface" : "border-border"),
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "grid shrink-0 place-items-center rounded-full font-semibold",
                  print ? "size-5 border text-[9pt]" : "mt-0.5 size-7 text-sm",
                  correct
                    ? print
                      ? "border-correct bg-correct text-surface"
                      : "bg-correct text-surface"
                    : print
                      ? "border-border"
                      : "bg-surface-muted text-text-muted",
                )}
              >
                {correct && !print ? <Check size={15} /> : LETTERS[index]}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cx(
                    "block",
                    print ? "text-[11pt]" : "text-base",
                    correct && "font-semibold",
                    font(first),
                  )}
                >
                  {option}
                </span>
                {other ? (
                  <span
                    className={cx(
                      "block text-text-muted",
                      print ? "text-[10pt]" : "text-sm",
                      font(second!),
                    )}
                  >
                    {other}
                  </span>
                ) : null}
              </span>
              {correct ? (
                <span
                  className={cx(
                    "shrink-0 font-semibold text-correct",
                    print ? "text-[9pt]" : "mt-1 text-xs",
                  )}
                >
                  ✓ Correct
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      {showAnswer ? (
        <div
          className={cx(
            print ? "mt-2 border-l-2 border-border pl-3" : "mt-5 rounded-xl bg-surface-muted p-4",
          )}
        >
          <p
            className={cx(
              "font-semibold tracking-wide text-text-muted uppercase",
              print ? "text-[8pt]" : "mb-1 text-xs",
            )}
          >
            Explanation
          </p>
          {langs.map((lang) => {
            const explanation = payload.translations[lang]?.explanation;
            return (
              <p
                key={lang}
                lang={lang}
                className={cx(
                  "whitespace-pre-line",
                  print ? "text-[10pt]" : "text-[15px] leading-relaxed",
                  lang !== first && "mt-1.5 text-text-muted",
                  !explanation && "text-caution",
                  font(lang),
                )}
              >
                {explanation ?? `No ${lang === "as" ? "Assamese" : "English"} explanation`}
              </p>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
