import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ShareSheet } from "@/components/share-card.tsx";
import { Button, Card, Loading, Message, ProgressBar, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { refreshPack } from "@/lib/pack.ts";
import { useSettings } from "@/lib/settings.ts";
import { useSession } from "@/lib/session.ts";
import { startDailyQuiz, startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Home } from "@/lib/types.ts";

/** Two taps to studying: Continue or the daily quiz are always at the top. */
export default function HomeScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const current = useSession((s) => s.current);
  const home = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/home") });
  const [starting, setStarting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const data = home.data;
  const packSize = useSettings((s) => s.packSize);

  // Keep questions on the phone for when there is no connection (quietly, when it runs low).
  useEffect(() => {
    if (data?.paper) refreshPack(data.paper.id, packSize).catch(() => undefined);
  }, [data?.paper, packSize]);

  const answered = current
    ? Object.values(current.answers).filter((a) => a.selected !== null).length
    : 0;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.background }}>
      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[12] }}
        refreshControl={
          <RefreshControl refreshing={home.isRefetching} onRefresh={() => void home.refetch()} />
        }
      >
        <View style={{ gap: 2, marginTop: space[2] }}>
          <Text variant="caption" color={c.textMuted}>
            {data?.paper ? pick(data.paper.exam) : t("appName")}
          </Text>
          <Text variant="title" weight="bold">
            {t("greeting")}
          </Text>
        </View>

        {current ? (
          <Card
            onPress={() => router.push("/session")}
            accessibilityLabel={t("continueCard")}
            style={{ borderColor: c.accent, borderWidth: 2 }}
          >
            <Row>
              <Ionicons name="play-circle" size={28} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{t("continueCard")}</Text>
                <Text variant="caption" color={c.textMuted}>
                  {current.title} ·{" "}
                  {t("continueBody", { done: answered, total: current.questions.length })}
                </Text>
              </View>
            </Row>
          </Card>
        ) : null}

        {home.isPending ? <Loading /> : null}
        {home.isError ? (
          <Message
            icon={home.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
            title={home.error instanceof Offline ? t("offline") : t("somethingWrong")}
            action={t("retry")}
            onAction={() => home.refetch()}
          />
        ) : null}

        {data ? (
          <>
            {data.dailyQuiz && data.paper ? (
              <Card>
                <Row>
                  <Ionicons
                    name={data.dailyQuiz.done ? "checkmark-circle" : "sunny-outline"}
                    size={26}
                    color={data.dailyQuiz.done ? c.correct : c.accent}
                  />
                  <View style={{ flex: 1 }}>
                    <Text variant="heading" weight="semibold">
                      {t("dailyQuiz")}
                    </Text>
                    <Text variant="caption" color={c.textMuted}>
                      {data.dailyQuiz.done
                        ? t("dailyQuizDone")
                        : t("dailyQuizBody", { n: data.dailyQuiz.questionCount })}
                    </Text>
                  </View>
                </Row>
                {!data.dailyQuiz.done ? (
                  <Button
                    title={t("start")}
                    loading={starting}
                    onPress={async () => {
                      setStarting(true);
                      try {
                        await startDailyQuiz(data.paper!.id, t("dailyQuiz"));
                      } finally {
                        setStarting(false);
                      }
                    }}
                  />
                ) : null}
              </Card>
            ) : null}

            <Row style={{ alignItems: "stretch" }}>
              <Card style={{ flex: 1 }}>
                <Text variant="caption" color={c.textMuted}>
                  {t("todayGoal")}
                </Text>
                <Text variant="heading" weight="bold">
                  {t("goalProgress", { n: data.today.answered, goal: data.today.goal })}
                </Text>
                <ProgressBar
                  value={data.today.answered / Math.max(1, data.today.goal)}
                  color={data.today.answered >= data.today.goal ? c.correct : undefined}
                />
                {data.plan.remaining !== null ? (
                  <Text
                    variant="caption"
                    color={data.plan.remaining > 0 ? c.textMuted : c.caution}
                    onPress={() => router.push("/plans")}
                  >
                    {data.plan.remaining > 0
                      ? t("freeLeft", { n: data.plan.remaining })
                      : t("freeLeftNone")}
                  </Text>
                ) : null}
              </Card>
              <Card
                style={{ flex: 1 }}
                onPress={data.streak.current >= 2 ? () => setSharing(true) : undefined}
                accessibilityLabel={`${t("streakDays", { n: data.streak.current })}, ${t("share")}`}
              >
                <Row style={{ justifyContent: "space-between" }}>
                  <Ionicons
                    name="flame"
                    size={22}
                    color={data.streak.current > 0 ? c.caution : c.textMuted}
                  />
                  {data.streak.current >= 2 ? (
                    <Ionicons name="share-social-outline" size={18} color={c.textMuted} />
                  ) : null}
                </Row>
                <Text weight="semibold">{t("streakDays", { n: data.streak.current })}</Text>
              </Card>
              <ShareSheet
                visible={sharing}
                onClose={() => setSharing(false)}
                data={{ kind: "streak", days: data.streak.current }}
              />
            </Row>

            {data.revisionDue > 0 ? (
              <Card
                onPress={() => startRevision("due", t("revision"))}
                accessibilityLabel={t("revisionDue", { n: data.revisionDue })}
              >
                <Row>
                  <Ionicons name="refresh-circle-outline" size={26} color={c.accent} />
                  <Text weight="semibold" style={{ flex: 1 }}>
                    {t("revisionDue", { n: data.revisionDue })}
                  </Text>
                  <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
                </Row>
              </Card>
            ) : null}

            {data.paper ? (
              <Card
                onPress={() =>
                  router.push({ pathname: "/exam-info", params: { paperId: data.paper!.id } })
                }
              >
                <Row>
                  <Ionicons name="calendar-outline" size={24} color={c.accent} />
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold">
                      {data.countdown
                        ? t(data.countdown.isTentative ? "examInTentative" : "examIn", {
                            n: data.countdown.daysLeft,
                          })
                        : t("examInfo")}
                    </Text>
                    <Text variant="caption" color={c.textMuted}>
                      {pick(data.paper.exam)}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
                </Row>
              </Card>
            ) : (
              <Message
                title={t("noPaper")}
                action={t("change")}
                onAction={() => router.push("/onboarding")}
              />
            )}

            {data.tip ? (
              <Card style={{ backgroundColor: c.surfaceMuted }}>
                <Text variant="caption" weight="semibold" color={c.accent}>
                  {t("tipOfDay")}
                </Text>
                {data.tip.title ? <Text weight="semibold">{data.tip.title}</Text> : null}
                <Text>{data.tip.body}</Text>
              </Card>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
