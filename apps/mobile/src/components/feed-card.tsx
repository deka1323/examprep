import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useRef, useState, type ComponentProps } from "react";
import { Pressable, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown, ZoomIn } from "react-native-reanimated";

import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useFeed } from "@/lib/feed.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { FeedItem, Lang } from "@/lib/types.ts";

import { textsFor } from "./question-view.tsx";
import { RichText } from "./rich-text.tsx";
import { OptionTile, type OptionState } from "./option-tile.tsx";
import { Chip, Row, Text } from "./ui.tsx";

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
 * A question as a post: why it's here (a coloured band for revision, a past mistake or a weak
 * topic), what it's for (exam, subject › topic), the stem in full at reading size,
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
  const { c, space, radius, shadow, category } = useTheme();
  const { t, pick } = useT();
  const question = item.question;
  const topicColor = category(question.topic?.path.split("/")[0] ?? "");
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
  // Why this card is here, as a coloured band across its top.
  const band = reason
    ? {
        REVISION: { bg: c.accentSoft, fg: c.onAccentSoft, icon: "refresh" as const },
        MISTAKE: { bg: c.wrongSurface, fg: c.wrong, icon: "alert-circle" as const },
        WEAK: { bg: c.highlightSoft, fg: c.onHighlightSoft, icon: "trending-up" as const },
      }[item.reason as "REVISION" | "MISTAKE" | "WEAK"]
    : null;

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
        borderRadius: radius.card,
        boxShadow: shadow.sm,
        paddingTop: space[4],
        paddingHorizontal: space[4],
        paddingBottom: space[1],
        gap: space[3],
        overflow: "hidden",
        borderColor: band ? band.bg : c.border,
      }}
    >
      {band && reason ? (
        <View
          style={{
            marginTop: -space[4],
            marginHorizontal: -space[4],
            paddingHorizontal: space[4],
            paddingVertical: space[2],
            backgroundColor: band.bg,
            flexDirection: "row",
            alignItems: "center",
            gap: space[2],
          }}
        >
          <Ionicons name={band.icon} size={16} color={band.fg} />
          <Text variant="caption" weight="bold" color={band.fg}>
            {t(reason)}
          </Text>
        </View>
      ) : null}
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
            <View
              style={{
                backgroundColor: topicColor.soft,
                borderRadius: radius.pill,
                paddingHorizontal: space[2],
                paddingVertical: 2,
              }}
            >
              <Text variant="caption" weight="semibold" color={topicColor.onSoft}>
                {pick(question.topic)}
              </Text>
            </View>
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
          const state: OptionState = !answered
            ? "idle"
            : isCorrect
              ? "correct"
              : isChosen
                ? "wrong"
                : "dim";
          return (
            <OptionTile
              key={index}
              compact
              width={grid ? "48.5%" : "100%"}
              letter={LETTERS[index] ?? ""}
              state={state}
              onPress={() => choose(index)}
              disabled={Boolean(answered)}
              checked={isChosen}
              accessibilityLabel={`${LETTERS[index]}. ${option}${
                answered && isCorrect ? `, ${t("correctAnswer")}` : ""
              }`}
            >
              <RichText
                text={option}
                variant="option"
                color={state === "dim" ? c.textMuted : c.text}
                math={main.math}
              />
            </OptionTile>
          );
        })}
      </View>

      {answered ? (
        <Animated.View entering={FadeInDown.duration(240)} style={{ gap: space[2] }}>
          <View
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            {answered.correct ? (
              <Animated.View entering={ZoomIn.springify().damping(14)}>
                <Chip
                  tone="highlight"
                  icon="sparkles"
                  label={t("feedCorrect", { n: POINTS[question.difficulty] })}
                />
              </Animated.View>
            ) : (
              <Text weight="bold" color={c.wrong}>
                {t("feedWrong", { letter: LETTERS[question.correctOption] ?? "" })}
              </Text>
            )}
            {item.correctPct !== null ? (
              <Text variant="caption" color={c.textMuted}>
                {t("feedPct", { n: item.correctPct })}
              </Text>
            ) : null}
          </View>
          {main.explanation ? (
            <View
              style={{
                backgroundColor: c.accentSoft,
                borderRadius: radius.lg,
                padding: space[3],
                gap: space[1],
              }}
            >
              <Row>
                <Ionicons name="bulb" size={15} color={c.onAccentSoft} />
                <Text variant="caption" weight="bold" color={c.onAccentSoft}>
                  {t("explanation")}
                </Text>
              </Row>
              <RichText text={main.explanation} variant="explanation" math={main.math} />
              {!answered.correct && main.optionRationales?.[answered.selected] ? (
                <Text variant="explanation" color={c.textMuted}>
                  {`${LETTERS[answered.selected]}: ${main.optionRationales[answered.selected]}`}
                </Text>
              ) : null}
            </View>
          ) : null}
        </Animated.View>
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
