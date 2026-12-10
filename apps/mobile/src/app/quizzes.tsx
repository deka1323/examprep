import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { View } from "react-native";

import { AdBanner } from "@/components/ad-banner.tsx";
import { IconTile } from "@/components/feature-tile.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { Avatar, Button, HeroCard, PressableScale, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Board, GroupItem } from "@/lib/types.ts";

/**
 * Quizzes: live quizzes first and largest, the student's rank (the leaderboard opens over the
 * page), a one-line way into challenges, and their groups as a plain list.
 */
export default function QuizzesScreen() {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const paperId = usePrimaryPaper();
  const params = new URLSearchParams({
    scope: "GLOBAL",
    period: "WEEKLY",
    ...(paperId ? { paperId } : {}),
  }).toString();
  const board = useQuery({
    queryKey: ["board", params],
    queryFn: () => api<Board>(`/leaderboards?${params}`),
    staleTime: 30_000,
  });
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api<GroupItem[]>("/groups") });
  const rank = board.data?.me;

  const leaderboardButton = (
    <PressableScale
      onPress={() => router.push("/leaderboard")}
      haptics="light"
      scale={0.94}
      accessibilityRole="button"
      accessibilityLabel={t("quizzesBoardOpen")}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[1],
        minHeight: 40,
        paddingLeft: space[2],
        paddingRight: space[3],
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        boxShadow: shadow.sm,
      }}
    >
      <Icon3D name="trophy" size={24} />
      <Text variant="caption" weight="bold">
        {t("quizzesBoardOpen")}
      </Text>
    </PressableScale>
  );

  return (
    <Screen backdrop="rose">
      <PageHeader title={t("quizzesTitle")} right={leaderboardButton} />

      {/* Live quiz: the main thing here */}
      <Rise index={0}>
        <HeroCard style={{ gap: space[4], padding: space[5] }}>
          <Row style={{ gap: space[3], alignItems: "center" }}>
            <View style={{ flex: 1, gap: space[1] }}>
              <Row style={{ gap: 6 }}>
                <View
                  style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: "#4ADE80" }}
                />
                <Text variant="caption" weight="bold" style={{ letterSpacing: 0.6 }}>
                  {t("liveBadge").toUpperCase()}
                </Text>
              </Row>
              <Text variant="title" weight="bold">
                {t("quizzesLiveTitle")}
              </Text>
              <Text variant="caption" style={{ opacity: 0.9 }}>
                {t("quizzesLiveBody")}
              </Text>
            </View>
            <Icon3D name="zap" size={80} />
          </Row>
          <Row style={{ gap: space[2] }}>
            <Button
              title={t("quizzesHost")}
              icon="add-circle"
              variant="inverse"
              style={{ flex: 1 }}
              onPress={() => router.push("/live-host")}
            />
            <Button
              title={t("quizzesJoin")}
              icon="enter"
              variant="glass"
              style={{ flex: 1 }}
              onPress={() => router.push("/live-join")}
            />
          </Row>
        </HeroCard>
      </Rise>

      {/* Your rank: opens the leaderboard */}
      <Rise index={1}>
        <PressableScale
          onPress={() => router.push("/leaderboard")}
          haptics="light"
          scale={0.98}
          accessibilityRole="button"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[3],
            padding: space[3],
            paddingRight: space[4],
            borderRadius: radius.card,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            boxShadow: shadow.sm,
          }}
        >
          <IconTile art="crown" color="orange" size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="caption" color={c.textMuted}>
              {t("quizzesRankLabel")}
            </Text>
            {rank ? (
              <Row style={{ gap: space[2], alignItems: "baseline" }}>
                <Text variant="title" weight="bold">
                  {`#${rank.rank}`}
                </Text>
                <Text variant="caption" weight="semibold" color={c.textMuted}>
                  {t("pointsShort", { n: rank.points })}
                </Text>
              </Row>
            ) : (
              <Text weight="semibold">{t("quizzesRankNone")}</Text>
            )}
          </View>
          <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
        </PressableScale>
      </Rise>

      {/* Challenge a friend: one line; the full page opens on a tap */}
      <Rise index={2}>
        <PressableScale
          onPress={() => router.push("/challenges")}
          haptics="light"
          scale={0.98}
          accessibilityRole="button"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[3],
            padding: space[3],
            paddingRight: space[4],
            borderRadius: radius.card,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            boxShadow: shadow.sm,
          }}
        >
          <IconTile art="swords" color="rose" size={52} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text weight="bold">{t("challengeTitle")}</Text>
            <Text variant="caption" color={c.textMuted}>
              {t("quizzesChallengeSub")}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
        </PressableScale>
      </Rise>

      {/* Groups: a plain list */}
      <Rise index={3} style={{ gap: space[1], marginTop: space[2] }}>
        <Row style={{ alignItems: "center" }}>
          <Text variant="heading" weight="bold" style={{ flex: 1 }}>
            {t("groupsTitle")}
          </Text>
          <PressableScale
            onPress={() => router.push("/groups-new")}
            haptics="light"
            accessibilityRole="button"
            accessibilityLabel={`${t("groupCreate")} / ${t("groupJoin")}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              minHeight: 36,
              paddingHorizontal: space[3],
              borderRadius: radius.pill,
              backgroundColor: c.accentSoft,
            }}
          >
            <Ionicons name="add" size={16} color={c.onAccentSoft} />
            <Text variant="caption" weight="bold" color={c.onAccentSoft}>
              {t("quizzesGroupsNew")}
            </Text>
          </PressableScale>
        </Row>
        {groups.data?.length === 0 ? (
          <Row style={{ gap: space[3], paddingVertical: space[3] }}>
            <Icon3D name="busts" size={48} />
            <Text variant="caption" color={c.textMuted} style={{ flex: 1 }}>
              {t("quizzesNoGroups")}
            </Text>
          </Row>
        ) : null}
        {groups.data?.map((g, i) => (
          <View key={g.id}>
            {i ? <View style={{ height: 1, backgroundColor: c.border, marginLeft: 58 }} /> : null}
            <PressableScale
              onPress={() => router.push({ pathname: "/group", params: { id: g.id } })}
              haptics="light"
              scale={0.98}
              accessibilityRole="button"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space[3],
                minHeight: 64,
                paddingVertical: space[2],
              }}
            >
              <Avatar name={g.name} size={44} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text weight="semibold" numberOfLines={1}>
                  {g.name}
                </Text>
                <Text variant="caption" color={c.textMuted}>
                  {t("groupMembers", { n: g.members })}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </PressableScale>
          </View>
        ))}
      </Rise>
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}
