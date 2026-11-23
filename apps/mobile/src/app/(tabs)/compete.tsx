import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button, Card, Chip, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, ApiError, Offline } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Board, BoardPeriod, BoardRow, BoardScope, Me, PreviousBoard } from "@/lib/types.ts";

const PERIODS: BoardPeriod[] = ["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"];
const SCOPES: BoardScope[] = ["GLOBAL", "DISTRICT", "BLOCK", "VILLAGE"];
const MEDAL = ["#C9A227", "#9AA3AE", "#B07A4A"];

/** Live quizzes with friends, and leaderboards. */
export default function CompeteScreen() {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const paperId = usePrimaryPaper();
  const [period, setPeriod] = useState<BoardPeriod>("WEEKLY");
  const [scope, setScope] = useState<BoardScope>("GLOBAL");
  const [mine, setMine] = useState(true);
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

  const row = (r: BoardRow, highlight: boolean) => (
    <Row
      key={`${r.rank}-${r.userId}`}
      style={{
        minHeight: 52,
        paddingHorizontal: space[3],
        borderRadius: radius.md,
        backgroundColor: highlight ? c.surfaceMuted : "transparent",
      }}
    >
      <View style={{ width: 36, alignItems: "center" }}>
        {r.rank <= 3 ? (
          <Ionicons
            name="medal"
            size={22}
            color={MEDAL[r.rank - 1]}
            accessibilityLabel={String(r.rank)}
          />
        ) : (
          <Text weight="semibold" color={c.textMuted}>
            {String(r.rank)}
          </Text>
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text weight={highlight ? "bold" : "medium"} numberOfLines={1}>
          {r.name}
        </Text>
        {r.district && scope === "GLOBAL" ? (
          <Text variant="caption" color={c.textMuted}>
            {pick(r.district)}
          </Text>
        ) : null}
      </View>
      <Text weight="semibold">{t("pointsShort", { n: r.points })}</Text>
    </Row>
  );

  const data = board.data;
  const meInTop = data?.rows.some((r) => r.userId === myId);

  return (
    <Screen>
      <Text variant="title" weight="bold" style={{ marginTop: space[2] }}>
        {t("competeTitle")}
      </Text>
      <Card>
        <Row>
          <Ionicons name="flash" size={24} color={c.accent} />
          <View style={{ flex: 1 }}>
            <Text variant="heading" weight="semibold">
              {t("liveTitle")}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {t("liveBody")}
            </Text>
          </View>
        </Row>
        <Row>
          <Button
            title={t("hostLive")}
            icon="people"
            onPress={() => router.push("/live-host")}
            style={{ flex: 1 }}
          />
          <Button
            title={t("joinLive")}
            variant="secondary"
            onPress={() => router.push("/live-join")}
            style={{ flex: 1 }}
          />
        </Row>
      </Card>
      <Text variant="heading" weight="semibold">
        {t("leaderboards")}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2] }}
      >
        {PERIODS.map((p) => (
          <Chip
            key={p}
            label={t(`period${p}` as Key)}
            selected={period === p}
            onPress={() => setPeriod(p)}
          />
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2] }}
      >
        {SCOPES.map((s) => (
          <Chip
            key={s}
            label={t(`scope${s}` as Key)}
            selected={scope === s}
            onPress={() => setScope(s)}
          />
        ))}
        {paperId ? (
          <>
            <Chip label={t("myExamOnly")} selected={mine} onPress={() => setMine(true)} />
            <Chip label={t("allExams")} selected={!mine} onPress={() => setMine(false)} />
          </>
        ) : null}
      </ScrollView>

      {data && !data.eligible ? (
        <Card style={{ backgroundColor: c.surfaceMuted }}>
          <Text>{t("guestBoards")}</Text>
          <Button title={t("signIn")} variant="secondary" onPress={() => router.push("/sign-in")} />
        </Card>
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

      {data ? (
        <Card style={{ padding: space[2], gap: 0 }}>
          {data.place ? (
            <Text
              variant="caption"
              weight="semibold"
              color={c.textMuted}
              style={{ padding: space[2] }}
            >
              {pick(data.place)}
            </Text>
          ) : null}
          {data.rows.length === 0 ? (
            <Text color={c.textMuted} style={{ padding: space[3] }}>
              {t("emptyBoard")}
            </Text>
          ) : (
            data.rows.map((r) => row(r, r.userId === myId))
          )}
          {data.me && !meInTop ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: c.border,
                marginTop: space[2],
                paddingTop: space[2],
              }}
            >
              {row(
                {
                  rank: data.me.rank,
                  userId: myId ?? "",
                  name: me.data?.profile?.displayName ?? "",
                  district: null,
                  points: data.me.points,
                },
                true,
              )}
            </View>
          ) : null}
          {data.eligible && !data.me ? (
            <Text variant="caption" color={c.textMuted} style={{ padding: space[3] }}>
              {t("notOnBoard")}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {period !== "ALL_TIME" && previous.data?.rows.length ? (
        <Card>
          <Text variant="label" weight="semibold" color={c.textMuted}>
            {t("lastWinners")}
          </Text>
          {previous.data.rows.slice(0, 3).map((r) => row(r, r.userId === myId))}
        </Card>
      ) : null}

      <Text variant="caption" color={c.textMuted}>
        {t("howPoints")}
      </Text>
    </Screen>
  );
}
