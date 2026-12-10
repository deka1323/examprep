import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { Avatar, Button, PressableScale, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { ChallengeItem } from "@/lib/types.ts";

/** Challenges with friends: create one, open one from a code, and the ones already played. */
export default function ChallengesScreen() {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const paperId = usePrimaryPaper();
  const challenges = useQuery({
    queryKey: ["challenges"],
    queryFn: () => api<ChallengeItem[]>("/challenges"),
  });
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function create() {
    if (!paperId) {
      setProblem(t("noPaper"));
      return;
    }
    setCreating(true);
    setProblem(null);
    try {
      const created = await api<{ inviteCode: string }>("/challenges", {
        method: "POST",
        body: { examPaperId: paperId, questionCount: 10 },
      });
      router.push({ pathname: "/challenge", params: { code: created.inviteCode } });
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.code === "TOO_FEW_QUESTIONS"
          ? t("liveTooFew")
          : t("somethingWrong"),
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <Screen backdrop="rose">
      <PageHeader title={t("challengeTitle")} />
      <Rise index={0} style={{ alignItems: "center", gap: space[3], paddingVertical: space[2] }}>
        <Icon3D name="swords" size={96} />
        <Text color={c.textMuted} style={{ textAlign: "center", maxWidth: 320 }}>
          {t("challengesPageBody")}
        </Text>
      </Rise>
      <Rise index={1}>
        <Button title={t("challengeCreate")} icon="add" loading={creating} onPress={create} />
        {problem ? (
          <Text
            variant="caption"
            color={c.caution}
            style={{ textAlign: "center", marginTop: space[2] }}
          >
            {problem}
          </Text>
        ) : null}
      </Rise>

      <Rise index={2} style={{ gap: space[2] }}>
        <Text weight="bold">{t("challengesJoinTitle")}</Text>
        <Row
          style={{
            gap: space[2],
            padding: space[1],
            paddingLeft: space[4],
            borderRadius: radius.pill,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            boxShadow: shadow.sm,
          }}
        >
          <Ionicons name="key-outline" size={18} color={c.textMuted} />
          <TextInput
            value={code}
            onChangeText={(v) =>
              setCode(
                v
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 7),
              )
            }
            autoCapitalize="characters"
            placeholder={t("challengeCode")}
            placeholderTextColor={c.textMuted}
            accessibilityLabel={t("challengeCode")}
            style={{
              flex: 1,
              minHeight: 44,
              color: c.text,
              fontSize: 16,
              letterSpacing: 3,
            }}
          />
          <PressableScale
            onPress={() => router.push({ pathname: "/challenge", params: { code } })}
            disabled={code.length !== 7}
            haptics="light"
            accessibilityRole="button"
            accessibilityLabel={t("openChallenge")}
            style={{
              minHeight: 44,
              paddingHorizontal: space[4],
              borderRadius: radius.pill,
              backgroundColor: code.length === 7 ? c.accent : c.surfaceMuted,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text weight="bold" color={code.length === 7 ? c.onAccent : c.textMuted}>
              {t("openChallenge")}
            </Text>
          </PressableScale>
        </Row>
      </Rise>

      {challenges.data?.length ? (
        <Rise index={3} style={{ gap: space[1] }}>
          <Text weight="bold" style={{ marginBottom: space[1] }}>
            {t("myChallenges")}
          </Text>
          {challenges.data.map((ch, i) => (
            <View key={ch.inviteCode}>
              {i ? <View style={{ height: 1, backgroundColor: c.border, marginLeft: 56 }} /> : null}
              <PressableScale
                onPress={() =>
                  router.push({ pathname: "/challenge", params: { code: ch.inviteCode } })
                }
                haptics="light"
                scale={0.98}
                accessibilityRole="button"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[3],
                  minHeight: 60,
                  paddingVertical: space[2],
                }}
              >
                <Avatar name={ch.creator} size={42} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text weight="semibold" numberOfLines={1}>
                    {t("challengeFrom", { name: ch.creator })}
                  </Text>
                  <Text variant="caption" color={c.textMuted}>
                    {`${ch.inviteCode} · ${t("groupMembers", { n: ch.players })}`}
                  </Text>
                </View>
                {ch.open ? (
                  <View
                    style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.correct }}
                  />
                ) : null}
                <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
              </PressableScale>
            </View>
          ))}
        </Rise>
      ) : null}
    </Screen>
  );
}
