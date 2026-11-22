"use client";

import type { QuestionDraftPayload } from "@examprep/shared";
import { questionDraftPayloadSchema } from "@examprep/shared";
import { useEffect, useState } from "react";

import { Button, Card, ErrorNote, Input, Label, Select, Textarea, cx } from "./ui";

/**
 * Structured question editor: wording, options, the key, the explanation and difficulty in both
 * languages, validated against the shared contract. Used to approve drafts and to fix questions.
 */
export function DraftEditor({
  payload,
  pending,
  onCancel,
  onChange,
  onApprove,
  submitLabel = "Save & approve",
}: {
  payload: QuestionDraftPayload;
  pending: boolean;
  onCancel: () => void;
  onChange: (payload: QuestionDraftPayload) => void;
  onApprove: (payload: QuestionDraftPayload) => void;
  submitLabel?: string;
}) {
  const [draft, setDraft] = useState<QuestionDraftPayload>(() => structuredClone(payload));
  useEffect(() => onChange(draft), [draft, onChange]);
  const [error, setError] = useState<string | null>(null);
  const languages = (["en", "as"] as const).filter((lang) => draft.translations[lang]);

  function update(
    lang: "en" | "as",
    change: (t: NonNullable<QuestionDraftPayload["translations"]["en"]>) => void,
  ) {
    setDraft((current) => {
      const next = structuredClone(current);
      change(next.translations[lang]!);
      return next;
    });
  }

  function submit() {
    const result = questionDraftPayloadSchema.safeParse(draft);
    if (!result.success) {
      setError(
        result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      );
      return;
    }
    setError(null);
    onApprove(result.data);
  }

  return (
    <Card className="space-y-5 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <Label>Difficulty</Label>
          <Select
            value={draft.difficulty}
            onChange={(event) =>
              setDraft({
                ...draft,
                difficulty: event.target.value as QuestionDraftPayload["difficulty"],
              })
            }
          >
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </Select>
        </label>
        <label>
          <Label hint="same in both languages">Correct option</Label>
          <Select
            value={draft.correctOption}
            onChange={(event) => setDraft({ ...draft, correctOption: Number(event.target.value) })}
          >
            {draft.translations.en.options.map((option, index) => (
              <option key={index} value={index}>
                {String.fromCharCode(65 + index)}. {option}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {languages.map((lang) => {
        const t = draft.translations[lang]!;
        return (
          <fieldset key={lang} className="space-y-3" lang={lang}>
            <legend className="mb-1 text-sm font-bold">
              {lang === "en" ? "English" : "অসমীয়া (Assamese)"}
            </legend>
            <label className="block">
              <Label>Question</Label>
              <Textarea
                value={t.stem}
                className={lang === "as" ? "font-assamese" : undefined}
                onChange={(event) =>
                  update(lang, (x) => {
                    x.stem = event.target.value;
                  })
                }
              />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {t.options.map((option, index) => (
                <label key={index} className="block">
                  <Label>
                    Option {String.fromCharCode(65 + index)}
                    {index === draft.correctOption ? " ✓" : ""}
                  </Label>
                  <Input
                    value={option}
                    className={lang === "as" ? "font-assamese" : undefined}
                    onChange={(event) =>
                      update(lang, (x) => {
                        x.options[index] = event.target.value;
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <label className="block">
              <Label>Explanation</Label>
              <Textarea
                value={t.explanation ?? ""}
                className={cx("min-h-28", lang === "as" && "font-assamese")}
                onChange={(event) =>
                  update(lang, (x) => {
                    x.explanation = event.target.value || undefined;
                  })
                }
              />
            </label>
          </fieldset>
        );
      })}
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <Button variant="primary" onClick={submit} disabled={pending}>
          {submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
