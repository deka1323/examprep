import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { View } from "react-native";

import { featureColors, IconTile } from "@/components/feature-tile.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import { Loading, Message, PressableScale, ProgressBar, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { Offline } from "@/lib/api.ts";
import { pyqQuery, pyqTotals, type PyqYear } from "@/lib/papers.ts";
import { useTheme } from "@/lib/theme.tsx";

/**
 * Previous years' papers of one exam: how much is practised, then one slim row per year (newest
 * first). A tap opens that year's whole paper.
 */
export function PyqPapers({ paperId, label }: { paperId: string; label: string }) {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const years = useQuery(pyqQuery(paperId));
  const list = [...(years.data ?? [])].sort((a, b) => b.year - a.year);
  const { questions, share } = pyqTotals(list);

  if (years.isPending) return <Loading />;
  if (years.isError && !years.data)
    return (
      <Message
        icon={years.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
        title={years.error instanceof Offline ? t("offline") : t("somethingWrong")}
        action={t("retry")}
        onAction={() => years.refetch()}
      />
    );
  if (list.length === 0)
    return (
      <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[6] }}>
        <IconTile art="scroll" color="sky" size={72} />
        <Text color={c.textMuted} style={{ textAlign: "center" }}>
          {t("pyqEmpty")}
        </Text>
      </View>
    );

  return (
    <View style={{ gap: space[3] }}>
      <View style={{ gap: 6 }}>
        <Row style={{ justifyContent: "space-between" }}>
          <Text variant="caption" color={c.textMuted}>
            {`${list.length === 1 ? t("pyqPaperOne") : t("pyqPapersCount", { n: list.length })} · ${
              questions === 1 ? t("pyqQuestionOne") : t("pyqQuestions", { n: questions })
            }`}
          </Text>
          <Text variant="caption" weight="bold">
            {t("pyqPractised", { n: Math.round(share * 100) })}
          </Text>
        </Row>
        <ProgressBar value={share} height={6} trackColor={c.border} />
      </View>

      <Rise index={1}>
        <View
          style={{
            borderRadius: radius.card,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            boxShadow: shadow.sm,
            overflow: "hidden",
          }}
        >
          {list.map((y, i) => (
            <YearRow
              key={y.year}
              year={y}
              first={i === 0}
              onPress={() =>
                router.push({
                  pathname: "/pyq-paper",
                  params: { paperId, year: String(y.year), label },
                })
              }
            />
          ))}
        </View>
      </Rise>

      <Rise index={2}>
        <PressableScale
          onPress={() =>
            router.push({ pathname: "/exam-papers", params: { kind: "mocks", paperId } })
          }
          haptics="light"
          accessibilityRole="button"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[3],
            paddingHorizontal: space[3],
            paddingVertical: space[2] + 2,
            borderRadius: radius.lg,
            backgroundColor: `${featureColors.violet[1]}22`,
          }}
        >
          <Icon3D name="stopwatch" size={32} />
          <View style={{ flex: 1, gap: 1 }}>
            <Text variant="label" weight="bold">
              {t("pyqTipTitle")}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {t("pyqTipBody")}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
        </PressableScale>
      </Rise>
    </View>
  );
}

/** One year's paper: the year on a tile, its questions, and how far it is practised. */
function YearRow({
  year: y,
  first,
  onPress,
}: {
  year: PyqYear;
  /** The latest year is the first row. */
  first: boolean;
  onPress: () => void;
}) {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const part = Math.min(1, y.answered / Math.max(1, y.questions));
  const complete = part >= 1;
  const status = complete
    ? { label: t("pyqDone"), bg: c.correctSurface, fg: c.correct }
    : part > 0
      ? { label: `${Math.round(part * 100)}%`, bg: c.cautionSurface, fg: c.caution }
      : first
        ? { label: t("pyqLatest"), bg: c.accentSoft, fg: c.onAccentSoft }
        : null;
  const title = t("pyqYear", { year: y.year });
  const count = y.questions === 1 ? t("pyqQuestionOne") : t("pyqQuestions", { n: y.questions });
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      scale={0.99}
      accessibilityRole="button"
      accessibilityLabel={[title, count, status?.label].filter(Boolean).join(", ")}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        minHeight: 64,
        paddingHorizontal: space[3],
        paddingVertical: space[2] + 2,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.border,
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <IconTile art={complete ? "check" : "scroll"} color={complete ? "green" : "sky"} size={42} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="label" weight="bold">
          {title}
        </Text>
        <Text variant="caption" color={c.textMuted}>
          {count}
        </Text>
        {part > 0 && !complete ? (
          <View style={{ marginTop: 3 }}>
            <ProgressBar value={part} height={4} />
          </View>
        ) : null}
      </View>
      {status ? (
        <View
          style={{
            paddingHorizontal: space[2],
            paddingVertical: 3,
            borderRadius: radius.pill,
            backgroundColor: status.bg,
          }}
        >
          <Text variant="caption" weight="bold" color={status.fg} style={{ fontSize: 12 }}>
            {status.label}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </PressableScale>
  );
}
