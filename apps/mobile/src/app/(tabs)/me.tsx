import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import type { CategoryColor } from "@examprep/ui-tokens";
import { useState, type ComponentProps } from "react";
import { View } from "react-native";

import {
  Avatar,
  Button,
  Card,
  Chip,
  HeroCard,
  IconBadge,
  Message,
  PressableScale,
  Row,
  Screen,
  StatTile,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Home, Me, RevisionCounts } from "@/lib/types.ts";

const SOURCES: Array<{
  source: keyof RevisionCounts;
  key: Key;
  icon: "time" | "close-circle" | "help-circle" | "bookmark";
  tone: "accent" | "bad" | "highlight" | "neutral";
}> = [
  { source: "due", key: "revisionDueToday", icon: "time", tone: "accent" },
  { source: "mistakes", key: "mistakes", icon: "close-circle", tone: "bad" },
  { source: "guesses", key: "guesses", icon: "help-circle", tone: "highlight" },
  { source: "bookmarks", key: "bookmarks", icon: "bookmark", tone: "neutral" },
];

/** One row of a grouped list: a tinted icon square, a label, an optional value, a chevron. */
function ListRow({
  icon,
  tint,
  label,
  value,
  onPress,
  last,
}: {
  icon: ComponentProps<typeof Ionicons>["name"];
  tint: CategoryColor;
  label: string;
  value?: string;
  onPress: () => void;
  last?: boolean;
}) {
  const { c, space, radius } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      scale={0.99}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      style={{
        minHeight: 56,
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        paddingHorizontal: space[4],
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: c.surfaceMuted,
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: radius.sm,
          backgroundColor: tint.soft,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons name={icon} size={18} color={tint.onSoft} />
      </View>
      <Text weight="medium" style={{ flex: 1 }}>
        {label}
      </Text>
      {value ? (
        <Text weight="semibold" color={c.textMuted}>
          {value}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </PressableScale>
  );
}

/**
 * The student's own page: who they are, their XP and streak, lifetime numbers, revision piles,
 * and a grouped list for the plan, exams and settings.
 */
export default function MeScreen() {
  const { c, space, palette } = useTheme();
  const { t } = useT();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const revision = useQuery({
    queryKey: ["revision"],
    queryFn: () => api<RevisionCounts>("/revision"),
  });
  // The plan comes with home (already cached on the phone).
  const home = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/home") });
  const [empty, setEmpty] = useState(false);
  const stats = me.data?.stats;
  const name = me.data?.isAnonymous
    ? t("guestName")
    : me.data?.profile?.displayName || me.data?.phoneNumber || t("guestName");

  return (
    <Screen>
      <Text variant="title" weight="bold" style={{ marginTop: space[2] }}>
        {t("meTitle")}
      </Text>

      <HeroCard style={{ gap: space[3] }}>
        <Row style={{ gap: space[3] }}>
          <View style={{ borderRadius: 32, borderWidth: 3, borderColor: "rgba(255,255,255,0.5)" }}>
            <Avatar name={name} size={58} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" weight="bold" numberOfLines={1}>
              {name}
            </Text>
            {me.data?.phoneNumber && !me.data.isAnonymous ? (
              <Text variant="caption" style={{ opacity: 0.85 }}>
                {t("signedInAs", { phone: me.data.phoneNumber })}
              </Text>
            ) : null}
            <Row style={{ marginTop: space[1] }}>
              <Chip tone="highlight" icon="flash" label={t("xpPoints", { n: stats?.xp ?? 0 })} />
              <Chip
                tone="highlight"
                icon="flame"
                label={t("streakDays", { n: stats?.currentStreak ?? 0 })}
              />
            </Row>
          </View>
        </Row>
        {me.data?.isAnonymous ? (
          <View style={{ gap: space[2] }}>
            <Text variant="caption" style={{ opacity: 0.9 }}>
              {t("guestBody")}
            </Text>
            <Button
              title={t("signIn")}
              variant="inverse"
              icon="shield-checkmark"
              onPress={() => router.push("/sign-in")}
            />
          </View>
        ) : null}
      </HeroCard>

      <Row style={{ alignItems: "stretch", gap: space[3] }}>
        <StatTile
          value={stats?.totalAnswered ?? 0}
          label={t("totalAnswered")}
          icon="checkmark-done"
          tone="accent"
        />
        <StatTile
          value={
            stats?.totalAnswered
              ? `${Math.round((stats.totalCorrect / stats.totalAnswered) * 100)}%`
              : "–"
          }
          label={t("accuracy")}
          icon="analytics"
          tone="good"
        />
        <StatTile
          value={stats?.longestStreak ?? 0}
          label={t("bestStreak")}
          icon="flame"
          tone="highlight"
        />
      </Row>

      <Text variant="heading" weight="semibold">
        {t("revision")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[3] }}>
        {SOURCES.map(({ source, key, icon, tone }) => {
          const count = revision.data?.[source] ?? 0;
          return (
            <Card
              key={source}
              onPress={async () => setEmpty(!(await startRevision(source, t(key))))}
              accessibilityLabel={`${t(key)}: ${count}`}
              style={{ width: "47.5%", gap: space[2] }}
            >
              <Row style={{ justifyContent: "space-between" }}>
                <IconBadge icon={icon} tone={tone} size={36} />
                <Text
                  variant="title"
                  weight="bold"
                  color={count ? c.text : c.textMuted}
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {String(count)}
                </Text>
              </Row>
              <Text weight="medium" numberOfLines={2}>
                {t(key)}
              </Text>
            </Card>
          );
        })}
      </View>
      {empty ? <Message title={t("nothingToRevise")} /> : null}

      <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
        <ListRow
          icon="star"
          tint={palette.amber}
          label={t("myPlan")}
          value={t(`tier${home.data?.plan.tier ?? "FREE"}` as Key)}
          onPress={() => router.push("/plans")}
        />
        <ListRow
          icon="school"
          tint={palette.indigo}
          label={t("myExams")}
          onPress={() => router.push("/my-exams")}
        />
        <ListRow
          icon="settings"
          tint={palette.sky}
          label={t("settings")}
          onPress={() => router.push("/settings")}
          last
        />
      </Card>
      <View style={{ height: space[4] }} />
    </Screen>
  );
}
