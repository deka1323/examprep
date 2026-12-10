import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeInDown, FadeOut, LinearTransition } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { Backdrop } from "@/components/backdrop.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import {
  Avatar,
  Button,
  Chip,
  Gradient,
  IconButton,
  Loading,
  Message,
  PressableScale,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, ApiError, Offline } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Board, BoardPeriod, BoardRow, BoardScope, Me, PreviousBoard } from "@/lib/types.ts";

const PERIODS: BoardPeriod[] = ["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"];
const SCOPES: BoardScope[] = ["GLOBAL", "DISTRICT", "BLOCK", "VILLAGE"];
const MEDAL = ["#E3B21B", "#A7B0BC", "#C98A52"];

/**
 * The leaderboard, opened over Quizzes: the top three on a podium, then everyone else, with the
 * student's own place always in view. Filters stay folded away until asked for.
 */
export default function LeaderboardScreen() {
  const { c, space, radius, shadow } = useTheme();
  const { t, pick } = useT();
  const paperId = usePrimaryPaper();
  const [period, setPeriod] = useState<BoardPeriod>("WEEKLY");
  const [scope, setScope] = useState<BoardScope>("GLOBAL");
  const [mine, setMine] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const params = new URLSearchParams({
    scope,
    period,
    ...(mine && paperId ? { paperId } : {}),
  }).toString();
  const board = useQuery({
    queryKey: ["board", params],
    queryFn: () => api<Board>(`/leaderboards?${params}`),
    staleTime: 30_000,
  });
  const previous = useQuery({
    queryKey: ["board-previous", params],
    queryFn: () => api<PreviousBoard>(`/leaderboards/previous?${params}`),
    enabled: period !== "ALL_TIME",
  });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const myId = me.data?.id;
  const noPlace = board.error instanceof ApiError && board.error.code === "NO_PLACE";
  const data = board.data;
  const summary = [
    t(`period${period}` as Key),
    t(`scope${scope}` as Key),
    paperId ? (mine ? t("myExamOnly") : t("allExams")) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const row = (r: BoardRow, highlight: boolean) => (
    <Row
      key={`${r.rank}-${r.userId}`}
      style={{
        minHeight: 60,
        paddingHorizontal: space[3],
        gap: space[3],
        borderRadius: radius.lg,
        backgroundColor: highlight ? c.accentSoft : "transparent",
      }}
    >
      <Text
        weight="bold"
        color={highlight ? c.onAccentSoft : c.textMuted}
        style={{ width: 30, textAlign: "center", fontVariant: ["tabular-nums"] }}
      >
        {String(r.rank)}
      </Text>
      <Avatar name={r.name} size={38} />
      <View style={{ flex: 1 }}>
        <Text weight={highlight ? "bold" : "medium"} numberOfLines={1}>
          {highlight ? `${r.name || t("boardYou")}` : r.name}
        </Text>
        {r.district && scope === "GLOBAL" ? (
          <Text variant="caption" color={c.textMuted}>
            {pick(r.district)}
          </Text>
        ) : null}
      </View>
      <Text weight="bold" style={{ fontVariant: ["tabular-nums"] }}>
        {t("pointsShort", { n: r.points })}
      </Text>
    </Row>
  );

  /** The top three on steps: second, first, third. */
  const podium = (rows: BoardRow[]) => (
    <View
      style={{
        borderRadius: radius.card,
        overflow: "hidden",
        paddingTop: space[4],
        paddingHorizontal: space[3],
        boxShadow: shadow.md,
      }}
    >
      <Gradient colors={["#4C1D95", "#7C3AED"]} vertical />
      <Row style={{ alignItems: "flex-end", gap: space[2] }}>
        {[rows[1], rows[0], rows[2]].map((r, i) => {
          if (!r) return <View key={i} style={{ flex: 1 }} />;
          const first = r.rank === 1;
          const step = [70, 100, 54][i]!;
          const medal = MEDAL[r.rank - 1]!;
          return (
            <View key={r.userId} style={{ flex: 1, alignItems: "center", gap: space[1] }}>
              {first ? <Icon3D name="crown" size={34} /> : null}
              <Avatar name={r.name} size={first ? 64 : 52} ring={medal} />
              <Text
                variant="caption"
                weight="bold"
                color="#FFFFFF"
                numberOfLines={1}
                style={{ maxWidth: "100%" }}
              >
                {r.name}
              </Text>
              <Text
                variant="caption"
                color="#FFFFFF"
                style={{ opacity: 0.85, fontVariant: ["tabular-nums"] }}
              >
                {t("pointsShort", { n: r.points })}
              </Text>
              <View
                style={{
                  alignSelf: "stretch",
                  height: step,
                  borderTopLeftRadius: radius.md,
                  borderTopRightRadius: radius.md,
                  backgroundColor:
                    r.userId === myId ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.16)",
                  borderTopWidth: 4,
                  borderTopColor: medal,
                  alignItems: "center",
                  paddingTop: space[2],
                }}
              >
                <Text variant="title" weight="bold" color="#FFFFFF">
                  {String(r.rank)}
                </Text>
              </View>
            </View>
          );
        })}
      </Row>
    </View>
  );

  const meInList = data?.rows.some((r) => r.userId === myId);
  const pinned =
    data?.me && !meInList
      ? {
          rank: data.me.rank,
          userId: myId ?? "",
          name: me.data?.profile?.displayName ?? t("boardYou"),
          district: null,
          points: data.me.points,
        }
      : null;

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <Backdrop tone="violet" />
      {/* Title, the current filters in one line, and the filter button */}
      <View style={{ paddingHorizontal: space[4], paddingTop: space[2], gap: space[2] }}>
        <Row style={{ gap: space[2] }}>
          <Icon3D name="trophy" size={34} />
          <Text variant="title" weight="bold" style={{ flex: 1 }}>
            {t("quizzesBoardOpen")}
          </Text>
          <IconButton
            icon={filtersOpen ? "options" : "options-outline"}
            label={t("boardFilters")}
            active={filtersOpen}
            onPress={() => setFiltersOpen((v) => !v)}
          />
          <IconButton icon="close" label={t("close")} onPress={() => router.back()} />
        </Row>
        <PressableScale
          onPress={() => setFiltersOpen((v) => !v)}
          haptics="selection"
          accessibilityRole="button"
          accessibilityState={{ expanded: filtersOpen }}
          style={{
            flexDirection: "row",
            alignSelf: "flex-start",
            alignItems: "center",
            gap: space[1],
            paddingHorizontal: space[3],
            paddingVertical: space[1],
            borderRadius: radius.pill,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
          }}
        >
          <Ionicons name="funnel-outline" size={14} color={c.textMuted} />
          <Text variant="caption" weight="semibold" color={c.textMuted}>
            {summary}
          </Text>
          <Ionicons
            name={filtersOpen ? "chevron-up" : "chevron-down"}
            size={14}
            color={c.textMuted}
          />
        </PressableScale>
        {filtersOpen ? (
          <Animated.View
            entering={FadeInDown.duration(220)}
            exiting={FadeOut.duration(150)}
            style={{
              gap: space[3],
              padding: space[4],
              borderRadius: radius.card,
              backgroundColor: c.surface,
              borderWidth: 1,
              borderColor: c.border,
              boxShadow: shadow.md,
            }}
          >
            {[
              {
                label: t("boardPeriod"),
                chips: PERIODS.map((p) => ({
                  key: p,
                  label: t(`period${p}` as Key),
                  on: period === p,
                  press: () => setPeriod(p),
                })),
              },
              {
                label: t("boardPlace"),
                chips: SCOPES.map((s) => ({
                  key: s,
                  label: t(`scope${s}` as Key),
                  on: scope === s,
                  press: () => setScope(s),
                })),
              },
              ...(paperId
                ? [
                    {
                      label: t("boardExam"),
                      chips: [
                        {
                          key: "mine",
                          label: t("myExamOnly"),
                          on: mine,
                          press: () => setMine(true),
                        },
                        {
                          key: "all",
                          label: t("allExams"),
                          on: !mine,
                          press: () => setMine(false),
                        },
                      ],
                    },
                  ]
                : []),
            ].map((group) => (
              <View key={group.label} style={{ gap: space[2] }}>
                <Text variant="label" weight="bold" color={c.textMuted}>
                  {group.label.toUpperCase()}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
                  {group.chips.map((chip) => (
                    <Chip
                      key={chip.key}
                      label={chip.label}
                      selected={chip.on}
                      onPress={chip.press}
                    />
                  ))}
                </View>
              </View>
            ))}
            <Button title={t("close")} variant="secondary" onPress={() => setFiltersOpen(false)} />
          </Animated.View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[3], paddingBottom: space[12] }}
      >
        {data && !data.eligible ? (
          <Row
            style={{
              padding: space[3],
              gap: space[3],
              borderRadius: radius.lg,
              backgroundColor: c.surfaceMuted,
            }}
          >
            <Text variant="caption" style={{ flex: 1 }}>
              {t("guestBoards")}
            </Text>
            <Button
              title={t("signIn")}
              variant="secondary"
              onPress={() => router.push("/sign-in")}
            />
          </Row>
        ) : null}
        {board.isPending ? <Loading /> : null}
        {noPlace ? (
          <Message
            title={t("noPlace")}
            icon="location-outline"
            action={t("settings")}
            onAction={() => router.push("/settings")}
          />
        ) : null}
        {board.isError && !noPlace ? (
          <Message
            icon={board.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
            title={board.error instanceof Offline ? t("offline") : t("somethingWrong")}
            action={t("retry")}
            onAction={() => board.refetch()}
          />
        ) : null}
        {data && data.rows.length === 0 ? (
          <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[8] }}>
            <Icon3D name="trophy" size={80} />
            <Text color={c.textMuted} style={{ textAlign: "center" }}>
              {t("emptyBoard")}
            </Text>
          </View>
        ) : null}
        {data && data.rows.length ? (
          <Animated.View layout={LinearTransition} style={{ gap: space[3] }} key={params}>
            {data.place ? (
              <Text variant="caption" weight="semibold" color={c.textMuted}>
                {pick(data.place)}
              </Text>
            ) : null}
            {data.rows.length >= 3 ? <Rise index={0}>{podium(data.rows)}</Rise> : null}
            <Rise index={1}>
              <View
                style={{
                  borderRadius: radius.card,
                  backgroundColor: c.surface,
                  borderWidth: 1,
                  borderColor: c.border,
                  padding: space[1],
                }}
              >
                {(data.rows.length >= 3 ? data.rows.slice(3) : data.rows).map((r) =>
                  row(r, r.userId === myId),
                )}
                {data.eligible && !data.me ? (
                  <Text variant="caption" color={c.textMuted} style={{ padding: space[3] }}>
                    {t("notOnBoard")}
                  </Text>
                ) : null}
              </View>
            </Rise>
          </Animated.View>
        ) : null}

        {period !== "ALL_TIME" && previous.data?.rows.length ? (
          <View style={{ gap: space[1] }}>
            <Text variant="label" weight="bold" color={c.textMuted}>
              {t("lastWinners").toUpperCase()}
            </Text>
            {previous.data.rows.slice(0, 3).map((r) => row(r, r.userId === myId))}
          </View>
        ) : null}
        <Text variant="caption" color={c.textMuted}>
          {t("howPoints")}
        </Text>
      </ScrollView>

      {/* The student's own place, always in view when they are below the list */}
      {pinned ? (
        <View
          style={{
            paddingHorizontal: space[4],
            paddingVertical: space[2],
            backgroundColor: c.surface,
            borderTopWidth: 1,
            borderTopColor: c.border,
            boxShadow: shadow.lg,
          }}
        >
          {row(pinned, true)}
        </View>
      ) : null}
    </SafeAreaView>
  );
}
