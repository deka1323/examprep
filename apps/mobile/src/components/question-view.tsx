import { View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { useT } from "@/i18n/index.ts";
import type { Lang, Question, QuestionText } from "@/lib/types.ts";
import { useTheme } from "@/lib/theme.tsx";

import { RichText } from "./rich-text.tsx";
import { OptionTile, type OptionState } from "./option-tile.tsx";
import { Chip, IconBadge, Row, Text } from "./ui.tsx";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/** The text to show for a question: the chosen language, falling back to the other one. */
export function textsFor<T = QuestionText>(
  question: { translations: Partial<Record<Lang, T>> },
  lang: Lang,
  bilingual: boolean,
): T[] {
  const other: Lang = lang === "as" ? "en" : "as";
  const first = question.translations[lang] ?? question.translations[other];
  const second = question.translations[lang] ? question.translations[other] : undefined;
  return [first, bilingual ? second : undefined].filter((t) => t !== undefined);
}

/**
 * One question: topic chip (in its category colour), stem, full-width option tiles, and (once answered in practice)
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
  const { c, space, radius, category } = useTheme();
  const { t, pick } = useT();
  const texts = textsFor(question, lang, bilingual);
  const main = texts[0];
  if (!main) return null;
  // Colour by subject (the path's first segment), so every Maths topic shares one colour.
  const topicColor = category(question.topic?.path.split("/")[0] ?? "");

  return (
    <View style={{ gap: space[4] }}>
      <Row style={{ flexWrap: "wrap" }}>
        {question.topic ? (
          <View
            style={{
              backgroundColor: topicColor.soft,
              borderRadius: radius.pill,
              paddingHorizontal: space[3],
              paddingVertical: space[1],
            }}
          >
            <Text variant="caption" weight="semibold" color={topicColor.onSoft}>
              {pick(question.topic)}
            </Text>
          </View>
        ) : null}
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
          const state: OptionState = !revealed
            ? isChosen
              ? "chosen"
              : "idle"
            : isCorrect
              ? "correct"
              : isChosen
                ? "wrong"
                : "dim";
          return (
            <OptionTile
              key={index}
              letter={LETTERS[index] ?? ""}
              state={state}
              onPress={() => onSelect(index)}
              disabled={revealed}
              checked={isChosen}
              accessibilityLabel={`${LETTERS[index]}. ${texts.map((x) => x.options[index]).join(" / ")}${
                revealed && isCorrect ? `, ${t("correctAnswer")}` : ""
              }`}
            >
              {texts.map((text, which) => (
                <RichText
                  key={which}
                  text={text.options[index] ?? ""}
                  variant="option"
                  color={which > 0 || state === "dim" ? c.textMuted : undefined}
                  math={text.math}
                />
              ))}
            </OptionTile>
          );
        })}
      </View>

      {revealed && main.explanation ? (
        <Animated.View
          entering={FadeInDown.duration(260)}
          style={{
            backgroundColor: c.accentSoft,
            borderRadius: radius.card,
            padding: space[4],
            gap: space[2],
          }}
        >
          <Row>
            <IconBadge icon="bulb" tone="highlight" size={30} />
            <Text variant="label" weight="bold" color={c.onAccentSoft}>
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
        </Animated.View>
      ) : null}
    </View>
  );
}
