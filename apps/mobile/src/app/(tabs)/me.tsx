import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, Card, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Home, Me, RevisionCounts } from "@/lib/types.ts";

const SOURCES: Array<{
  source: keyof RevisionCounts;
  key: Key;
  icon: "time-outline" | "close-circle-outline" | "help-circle-outline" | "bookmark-outline";
}> = [
  { source: "due", key: "revisionDueToday", icon: "time-outline" },
  { source: "mistakes", key: "mistakes", icon: "close-circle-outline" },
  { source: "guesses", key: "guesses", icon: "help-circle-outline" },
  { source: "bookmarks", key: "bookmarks", icon: "bookmark-outline" },
];

export default function MeScreen() {
  const { c, space } = useTheme();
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

  return (
    <Screen>
      <Text variant="title" weight="bold" style={{ marginTop: space[2] }}>
        {t("meTitle")}
      </Text>

      {me.data?.isAnonymous ? (
        <Card>
          <Row>
            <Ionicons name="shield-checkmark-outline" size={24} color={c.accent} />
            <Text weight="semibold" style={{ flex: 1 }}>
              {t("guestTitle")}
            </Text>
          </Row>
          <Text color={c.textMuted}>{t("guestBody")}</Text>
          <Button title={t("signIn")} onPress={() => router.push("/sign-in")} />
        </Card>
      ) : me.data?.phoneNumber ? (
        <Text color={c.textMuted}>{t("signedInAs", { phone: me.data.phoneNumber })}</Text>
      ) : null}

      <Row style={{ alignItems: "stretch" }}>
        {[
          { label: t("totalAnswered"), value: String(stats?.totalAnswered ?? 0) },
          {
            label: t("accuracy"),
            value: stats?.totalAnswered
              ? `${Math.round((stats.totalCorrect / stats.totalAnswered) * 100)}%`
              : "–",
          },
          { label: t("bestStreak"), value: String(stats?.longestStreak ?? 0) },
        ].map((item) => (
          <Card key={item.label} style={{ flex: 1, alignItems: "center" }}>
            <Text variant="title" weight="bold">
              {item.value}
            </Text>
            <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
              {item.label}
            </Text>
          </Card>
        ))}
      </Row>

      <Text variant="heading" weight="semibold">
        {t("revision")}
      </Text>
      {SOURCES.map(({ source, key, icon }) => {
        const count = revision.data?.[source] ?? 0;
        return (
          <Card
            key={source}
            onPress={async () => setEmpty(!(await startRevision(source, t(key))))}
            accessibilityLabel={`${t(key)}: ${count}`}
          >
            <Row>
              <Ionicons name={icon} size={22} color={c.accent} />
              <Text weight="medium" style={{ flex: 1 }}>
                {t(key)}
              </Text>
              <Text weight="semibold" color={count ? c.text : c.textMuted}>
                {String(count)}
              </Text>
              <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
            </Row>
          </Card>
        );
      })}
      {empty ? <Message title={t("nothingToRevise")} /> : null}

      <Card onPress={() => router.push("/plans")} accessibilityLabel={t("myPlan")}>
        <Row>
          <Ionicons name="star-outline" size={22} color={c.accent} />
          <Text weight="medium" style={{ flex: 1 }}>
            {t("myPlan")}
          </Text>
          <Text weight="semibold" color={c.textMuted}>
            {t(`tier${home.data?.plan.tier ?? "FREE"}` as Key)}
          </Text>
          <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
        </Row>
      </Card>
      <Card onPress={() => router.push("/my-exams")} accessibilityLabel={t("myExams")}>
        <Row>
          <Ionicons name="school-outline" size={22} color={c.accent} />
          <Text weight="semibold" style={{ flex: 1 }}>
            {t("myExams")}
          </Text>
          <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
        </Row>
      </Card>
      <Card onPress={() => router.push("/settings")}>
        <Row>
          <Ionicons name="settings-outline" size={22} color={c.accent} />
          <Text weight="medium" style={{ flex: 1 }}>
            {t("settings")}
          </Text>
          <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
        </Row>
      </Card>
      <View style={{ height: space[4] }} />
    </Screen>
  );
}
