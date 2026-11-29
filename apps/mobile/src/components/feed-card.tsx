import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useRef, useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";

import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useFeed } from "@/lib/feed.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { FeedItem, Lang } from "@/lib/types.ts";

import { textsFor } from "./question-view.tsx";
import { RichText } from "./rich-text.tsx";
import { Text } from "./ui.tsx";

const LETTERS = ["A", "B", "C", "D", "E", "F"];
const POINTS = { EASY: 2, MEDIUM: 3, HARD: 5 } as const;

const REASON: Partial<Record<FeedItem["reason"], Key>> = {
  REVISION: "feedReasonREVISION",
  MISTAKE: "feedReasonMISTAKE",
  WEAK: "feedReasonWEAK",
};

function Action({
  icon,
  label,
  onPress,
  active,
  hideLabel,
}: {
  icon?: ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  active?: boolean;
  hideLabel?: boolean;
}) {
  const { c, space, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        paddingHorizontal: space[2],
        borderRadius: radius.sm,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        backgroundColor: pressed ? c.surfaceMuted : "transparent",
      })}
    >
      {icon ? <Ionicons name={icon} size={19} color={active ? c.accent : c.textMuted} /> : null}
      {hideLabel ? null : (
        <Text variant="caption" weight="medium" color={active ? c.accent : c.textMuted}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * A question as a post: what it's for (exam, subject › topic), the stem in full at reading size,
 * options as a 2×2 grid when short or a list otherwise, and the answer with its explanation right
 * inside the card once tapped. Quiet actions underneath.
 */
export const FeedCard = memo(function FeedCard({
  item,
  paperLabels,
  paperCount,
  primaryPaperId,
  onReport,
}: {
  item: FeedItem;
  paperLabels: Record<string, string>;
  paperCount: number;
  primaryPaperId: string | null;
  onReport: (questionId: string) => void;
}) {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const question = item.question;
  const appLang = useSettings((s) => s.questionLanguage);
  const [lang, setLang] = useState<Lang>(appLang);
  const [bookmarked, setBookmarked] = useState(question.bookmarked);
  const answered = useFeed((s) => s.answers[question.id]);
  const answer = useFeed((s) => s.answer);
  const setFilters = useFeed((s) => s.setFilters);
  const shownAt = useRef(Date.now());
  const queryClient = useQueryClient();
  const texts = textsFor(question, lang, false);
  const main = texts[0];
  if (!main) return null;
  const hasOther = Boolean(question.translations[lang === "as" ? "en" : "as"]);
  const grid =
    main.options.length === 4 && main.options.every((o) => o.length <= 14 && !o.includes("$"));
  // With one exam the badge says nothing new; with several it says which this counts for.
  const badge =
    paperCount < 2
      ? ""
      : item.paperIds.length > 1 && item.paperIds.length === paperCount
        ? t("feedAllN", { n: paperCount })
        : item.paperIds
            .map((id) => paperLabels[id])
            .filter(Boolean)
            .join(" · ");
  const dot = { EASY: c.correct, MEDIUM: c.caution, HARD: c.wrong }[question.difficulty];
  const reason = REASON[item.reason];

  function choose(index: number) {
    if (answered) return;
    const correct = index === question.correctOption;
    Haptics.notificationAsync(
      correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    ).catch(() => undefined);
    const paperId =
      primaryPaperId && item.paperIds.includes(primaryPaperId)
        ? primaryPaperId
        : (item.paperIds[0] ?? null);
    const first = Object.keys(useFeed.getState().answers).length === 0;
    void answer({
      question,
      selected: index,
      language: lang === "as" ? "AS" : "EN",
      startedAt: shownAt.current,
      paperId,
    }).then(() => {
      // The first answer of the day may start the streak: refresh the top bar's numbers.
      if (first) void queryClient.invalidateQueries({ queryKey: ["home"] });
    });
  }

  function toggleSave() {
    const next = !bookmarked;
    setBookmarked(next);
    api(`/questions/${question.id}/state`, { method: "PUT", body: { bookmarked: next } }).catch(
      () => setBookmarked(!next),
    );
  }

  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: radius.card,
        paddingTop: space[4],
        paddingHorizontal: space[4],
        paddingBottom: space[1],
        gap: space[3],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space[2] }}>
        {badge ? (
          <View
            style={{
              backgroundColor: c.surfaceMuted,
              borderRadius: radius.sm,
              paddingHorizontal: 7,
              paddingVertical: 2,
            }}
          >
            <Text variant="caption" weight="bold" color={c.accent}>
              {badge}
            </Text>
          </View>
        ) : null}
        {question.topic ? (
          <Pressable
            onPress={() => setFilters({ topicIds: [question.topic!.id], subjectId: null })}
            accessibilityRole="button"
            hitSlop={6}
          >
            <Text variant="caption" weight="medium" color={c.textMuted}>
              {pick(question.topic)}
            </Text>
          </Pressable>
        ) : null}
        {question.pyqYear ? (
          <View
            style={{
              backgroundColor: c.cautionSurface,
              borderRadius: radius.sm,
              paddingHorizontal: 7,
              paddingVertical: 2,
            }}
          >
            <Text variant="caption" weight="bold" color={c.caution}>
              {t("pyq", { year: question.pyqYear })}
            </Text>
          </View>
        ) : null}
        {reason ? (
          <Text variant="caption" weight="semibold" color={c.wrong}>
            {t(reason)}
          </Text>
        ) : null}
        <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} />
          <Text variant="caption" weight="semibold" color={c.textMuted}>
            {t(`level${question.difficulty}` as Key)}
          </Text>
        </View>
      </View>

      <RichText text={main.stem} variant="questionStem" weight="medium" math={main.math} />

      <View
        accessibilityRole="radiogroup"
        style={grid ? { flexDirection: "row", flexWrap: "wrap", gap: space[2] } : { gap: space[2] }}
      >
        {main.options.map((option, index) => {
          const isCorrect = index === question.correctOption;
          const isChosen = answered?.selected === index;
          const state = !answered ? "idle" : isCorrect ? "correct" : isChosen ? "wrong" : "dim";
          const palette = {
            idle: {
              bg: c.surface,
              border: c.border,
              fg: c.text,
              mark: c.surfaceMuted,
              markFg: c.textMuted,
            },
            dim: {
              bg: c.surface,
              border: c.border,
              fg: c.textMuted,
              mark: c.surfaceMuted,
              markFg: c.textMuted,
            },
            correct: {
              bg: c.correctSurface,
              border: c.correct,
              fg: c.text,
              mark: c.correct,
              markFg: c.surface,
            },
            wrong: {
              bg: c.wrongSurface,
              border: c.wrong,
              fg: c.text,
              mark: c.wrong,
              markFg: c.surface,
            },
          }[state];
          return (
            <Pressable
              key={index}
              onPress={() => choose(index)}
              disabled={Boolean(answered)}
              accessibilityRole="radio"
              accessibilityState={{ checked: isChosen, disabled: Boolean(answered) }}
              accessibilityLabel={`${LETTERS[index]}. ${option}${
                answered && isCorrect ? `, ${t("correctAnswer")}` : ""
              }`}
              style={({ pressed }) => ({
                width: grid ? "48.5%" : "100%",
                minHeight: 48,
                flexDirection: "row",
                alignItems: "center",
                gap: space[2],
                paddingHorizontal: space[3],
                paddingVertical: space[2],
                borderRadius: radius.md,
                borderWidth: state === "correct" || state === "wrong" ? 2 : 1,
                borderColor: palette.border,
                backgroundColor: pressed && !answered ? c.surfaceMuted : palette.bg,
              })}
            >
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  backgroundColor: palette.mark,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {state === "correct" || state === "wrong" ? (
                  <Ionicons
                    name={state === "correct" ? "checkmark" : "close"}
                    size={16}
                    color={palette.markFg}
                  />
                ) : (
                  <Text variant="caption" weight="semibold" color={palette.markFg}>
                    {LETTERS[index]}
                  </Text>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <RichText text={option} variant="option" color={palette.fg} math={main.math} />
              </View>
            </Pressable>
          );
        })}
      </View>

      {answered ? (
        <View style={{ gap: space[2] }}>
          <View
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            <Text weight="bold" color={answered.correct ? c.correct : c.wrong}>
              {answered.correct
                ? t("feedCorrect", { n: POINTS[question.difficulty] })
                : t("feedWrong", { letter: LETTERS[question.correctOption] ?? "" })}
            </Text>
            {item.correctPct !== null ? (
              <Text variant="caption" color={c.textMuted}>
                {t("feedPct", { n: item.correctPct })}
              </Text>
            ) : null}
          </View>
          {main.explanation ? (
            <View
              style={{
                backgroundColor: c.surfaceMuted,
                borderRadius: radius.md,
                padding: space[3],
                gap: space[1],
              }}
            >
              <Text variant="caption" weight="bold" color={c.textMuted}>
                {t("explanation")}
              </Text>
              <RichText text={main.explanation} variant="explanation" math={main.math} />
              {!answered.correct && main.optionRationales?.[answered.selected] ? (
                <Text variant="explanation" color={c.textMuted}>
                  {`${LETTERS[answered.selected]}: ${main.optionRationales[answered.selected]}`}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          borderTopWidth: 1,
          borderTopColor: c.surfaceMuted,
        }}
      >
        <Action
          icon={bookmarked ? "bookmark" : "bookmark-outline"}
          label={bookmarked ? t("feedSaved") : t("feedSave")}
          active={bookmarked}
          onPress={toggleSave}
        />
        {question.topic ? (
          <Action
            icon="add"
            label={t("feedMoreLike")}
            onPress={() => setFilters({ topicIds: [question.topic!.id], subjectId: null })}
          />
        ) : null}
        {hasOther ? (
          <Action
            label={lang === "as" ? "অ → A" : "A → অ"}
            onPress={() => setLang(lang === "as" ? "en" : "as")}
          />
        ) : null}
        <Action
          icon="flag-outline"
          label={t("feedReport")}
          hideLabel
          onPress={() => onReport(question.id)}
        />
      </View>
    </View>
  );
});
