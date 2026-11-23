import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { QuestionView, textsFor } from "@/components/question-view.tsx";
import { ShareButton } from "@/components/share-card.tsx";
import { Button, Card, ProgressBar, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { plainText } from "@/lib/plain-text.ts";
import { useResult } from "@/lib/result.ts";
import { useSettings } from "@/lib/settings.ts";
import { startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";

/** Encouraging, never shaming: what went well first, then a clear next step. */
export default function ResultScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const { session, summary } = useResult();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    // Home, progress and revision counts changed.
    queryClient.invalidateQueries().catch(() => undefined);
  }, [queryClient]);

  if (!session) {
    router.replace("/(tabs)");
    return null;
  }
  // Questions the student got to (a set ended early leaves the rest out of the review).
  const reached = Math.max(
    session.index + 1,
    ...session.questions.map((q, i) => (session.answers[q.id]?.selected != null ? i + 1 : 0)),
  );
  const answered = session.questions.filter((q) => session.answers[q.id]);
  const right = answered.filter((q) => session.answers[q.id]?.selected === q.correctOption).length;
  const wrongCount = answered.filter((q) => {
    const a = session.answers[q.id];
    return a?.selected !== null && a?.selected !== undefined && a.selected !== q.correctOption;
  }).length;
  const skipped = reached - right - wrongCount;

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={{ alignItems: "center", gap: space[2], marginTop: space[6] }}>
        <Ionicons name="ribbon-outline" size={44} color={c.accent} />
        <Text variant="title" weight="bold">
          {t("resultTitle")}
        </Text>
        <Text color={c.textMuted}>{session.title}</Text>
      </View>

      <Row style={{ alignItems: "stretch" }}>
        {[
          {
            label: t("correct"),
            value: summary?.correct ?? right,
            color: c.correct,
            icon: "checkmark-circle" as const,
          },
          {
            label: t("wrong"),
            value: summary?.wrong ?? wrongCount,
            color: c.wrong,
            icon: "close-circle" as const,
          },
          {
            label: t("skipped"),
            value: summary?.skipped ?? skipped,
            color: c.textMuted,
            icon: "remove-circle" as const,
          },
        ].map((item) => (
          <Card key={item.label} style={{ flex: 1, alignItems: "center" }}>
            <Ionicons name={item.icon} size={22} color={item.color} />
            <Text variant="title" weight="bold">
              {String(item.value)}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {item.label}
            </Text>
          </Card>
        ))}
      </Row>

      {summary ? (
        <Card>
          <Row style={{ justifyContent: "space-between" }}>
            <Text weight="semibold" color={c.accent}>
              {t("points", { n: summary.points })}
            </Text>
            <Row>
              <Ionicons name="flame" size={18} color={c.caution} />
              <Text weight="semibold">{t("streakDays", { n: summary.streak })}</Text>
            </Row>
          </Row>
          <Text variant="caption" color={c.textMuted}>
            {`${t("todayGoal")}: ${t("goalProgress", { n: summary.today.answered, goal: summary.today.goal })}`}
          </Text>
          <ProgressBar value={summary.today.answered / Math.max(1, summary.today.goal)} />
        </Card>
      ) : (
        <Card style={{ backgroundColor: c.cautionSurface, borderColor: c.cautionSurface }}>
          <Row>
            <Ionicons name="cloud-offline-outline" size={20} color={c.caution} />
            <Text color={c.caution} style={{ flex: 1 }}>
              {t("savedOffline")}
            </Text>
          </Row>
        </Card>
      )}

      {wrongCount > 0 ? (
        <Button
          title={t("reviseMistakes")}
          icon="refresh"
          onPress={() => startRevision("mistakes", t("mistakes"))}
        />
      ) : null}
      {session.challengeCode ? (
        <Button
          title={t("seeScoreboard")}
          icon="podium-outline"
          onPress={() =>
            router.replace({ pathname: "/challenge", params: { code: session.challengeCode! } })
          }
        />
      ) : null}
      {(summary?.correct ?? right) > 0 ? (
        <ShareButton
          data={
            session.challengeCode
              ? {
                  kind: "challenge",
                  correct: summary?.correct ?? right,
                  total: session.questions.length,
                  code: session.challengeCode,
                }
              : {
                  kind: "practice",
                  title: session.title,
                  correct: summary?.correct ?? right,
                  total: reached,
                  streak: summary?.streak,
                }
          }
          message={
            session.challengeCode
              ? t("challengeShareText", { code: session.challengeCode })
              : undefined
          }
        />
      ) : null}
      <Button
        title={t("practiseMore")}
        variant="secondary"
        onPress={() => router.replace("/(tabs)/practice")}
      />
      <Button title={t("backHome")} variant="ghost" onPress={() => router.replace("/(tabs)")} />

      <Text variant="heading" weight="semibold" style={{ marginTop: space[4] }}>
        {t("review")}
      </Text>
      {session.questions.slice(0, reached).map((q, index) => {
        const a = session.answers[q.id];
        const status =
          a?.selected == null ? "skip" : a.selected === q.correctOption ? "right" : "wrong";
        const icon = {
          right: "checkmark-circle",
          wrong: "close-circle",
          skip: "remove-circle",
        } as const;
        const color = { right: c.correct, wrong: c.wrong, skip: c.textMuted }[status];
        const expanded = open === q.id;
        return (
          <Card key={q.id} style={{ padding: 0, gap: 0 }}>
            <Pressable
              onPress={() => setOpen(expanded ? null : q.id)}
              style={{ padding: space[4] }}
              accessibilityRole="button"
              accessibilityState={{ expanded }}
            >
              <Row style={{ alignItems: "flex-start" }}>
                <Ionicons name={icon[status]} size={20} color={color} />
                <Text numberOfLines={expanded ? undefined : 2} style={{ flex: 1 }}>
                  {`${index + 1}. ${plainText(textsFor(q, settings.questionLanguage, false)[0]?.stem ?? "")}`}
                </Text>
              </Row>
            </Pressable>
            {expanded ? (
              <View style={{ padding: space[4], paddingTop: 0 }}>
                <QuestionView
                  question={q}
                  lang={settings.questionLanguage}
                  bilingual={settings.showBilingual}
                  selected={a?.selected ?? null}
                  revealed
                  onSelect={() => undefined}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
