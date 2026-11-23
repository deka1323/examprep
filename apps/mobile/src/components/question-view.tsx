import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";

import { useT } from "@/i18n/index.ts";
import type { Lang, Question, QuestionText } from "@/lib/types.ts";
import { useTheme } from "@/lib/theme.tsx";

import { RichText } from "./rich-text.tsx";
import { Chip, Row, Text } from "./ui.tsx";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/** The text to show for a question: the chosen language, falling back to the other one. */
export function textsFor(question: Question, lang: Lang, bilingual: boolean): QuestionText[] {
  const other: Lang = lang === "as" ? "en" : "as";
  const first = question.translations[lang] ?? question.translations[other];
  const second = question.translations[lang] ? question.translations[other] : undefined;
  return [first, bilingual ? second : undefined].filter((t): t is QuestionText => Boolean(t));
}

/**
 * One question: topic chip, stem, full-width option cards, and (once answered in practice)
 * the correct answer and explanation. Right and wrong always show an icon, not colour alone.
 */
export function QuestionView({
  question,
  lang,
  bilingual,
  selected,
  revealed,
  onSelect,
}: {
  question: Question;
  lang: Lang;
  bilingual: boolean;
  selected: number | null;
  /** Practice: show the key and explanation once an option is chosen. */
  revealed: boolean;
  onSelect: (index: number) => void;
}) {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const texts = textsFor(question, lang, bilingual);
  const main = texts[0];
  if (!main) return null;

  return (
    <View style={{ gap: space[4] }}>
      <Row style={{ flexWrap: "wrap" }}>
        {question.topic ? <Chip label={pick(question.topic)} /> : null}
        {question.pyqYear ? (
          <Chip label={t("pyq", { year: question.pyqYear })} tone="warn" />
        ) : null}
      </Row>

      <View style={{ gap: space[3] }}>
        {texts.map((text, index) => (
          <RichText
            key={index}
            text={text.stem}
            variant="questionStem"
            weight="medium"
            color={index > 0 ? c.textMuted : undefined}
            math={text.math}
          />
        ))}
      </View>

      <View style={{ gap: space[3] }} accessibilityRole="radiogroup">
        {main.options.map((_, index) => {
          const isCorrect = index === question.correctOption;
          const isChosen = index === selected;
          const state = !revealed
            ? isChosen
              ? "chosen"
              : "idle"
            : isCorrect
              ? "correct"
              : isChosen
                ? "wrong"
                : "idle";
          const palette = {
            idle: {
              bg: c.surface,
              border: c.border,
              marker: c.surfaceMuted,
              markerText: c.textMuted,
            },
            chosen: {
              bg: c.surfaceMuted,
              border: c.accent,
              marker: c.accent,
              markerText: c.onAccent,
            },
            correct: {
              bg: c.correctSurface,
              border: c.correct,
              marker: c.correct,
              markerText: c.surface,
            },
            wrong: { bg: c.wrongSurface, border: c.wrong, marker: c.wrong, markerText: c.surface },
          }[state];
          return (
            <Pressable
              key={index}
              onPress={() => onSelect(index)}
              disabled={revealed}
              accessibilityRole="radio"
              accessibilityState={{ checked: isChosen, disabled: revealed }}
              accessibilityLabel={`${LETTERS[index]}. ${texts.map((x) => x.options[index]).join(" / ")}${
                revealed && isCorrect ? `, ${t("correctAnswer")}` : ""
              }`}
              style={({ pressed }) => ({
                minHeight: 56,
                flexDirection: "row",
                alignItems: "center",
                gap: space[3],
                paddingHorizontal: space[4],
                paddingVertical: space[3],
                borderRadius: radius.md,
                borderWidth: state === "idle" ? 1 : 2,
                borderColor: palette.border,
                backgroundColor: pressed && !revealed ? c.surfaceMuted : palette.bg,
              })}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  backgroundColor: palette.marker,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {state === "correct" || state === "wrong" ? (
                  <Ionicons
                    name={state === "correct" ? "checkmark" : "close"}
                    size={20}
                    color={palette.markerText}
                  />
                ) : (
                  <Text variant="label" weight="semibold" color={palette.markerText}>
                    {LETTERS[index]}
                  </Text>
                )}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                {texts.map((text, which) => (
                  <RichText
                    key={which}
                    text={text.options[index] ?? ""}
                    variant="option"
                    color={which > 0 ? c.textMuted : undefined}
                    math={text.math}
                  />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>

      {revealed && main.explanation ? (
        <View
          style={{
            backgroundColor: c.surface,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: c.border,
            padding: space[4],
            gap: space[2],
          }}
        >
          <Row>
            <Ionicons name="bulb-outline" size={18} color={c.accent} />
            <Text variant="label" weight="semibold" color={c.accent}>
              {t("explanation")}
            </Text>
          </Row>
          <RichText text={main.explanation} variant="explanation" math={main.math} />
          {selected !== null &&
          selected !== question.correctOption &&
          main.optionRationales?.[selected] ? (
            <Text variant="explanation" color={c.textMuted}>
              {`${LETTERS[selected]}: ${main.optionRationales[selected]}`}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
