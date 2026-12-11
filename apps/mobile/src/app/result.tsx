import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { QuestionView, textsFor } from "@/components/question-view.tsx";
import { ShareButton } from "@/components/share-card.tsx";
import { Confetti, ScoreRing } from "@/components/celebrate.tsx";
import {
  Button,
  Card,
  Chip,
  HeroCard,
  ProgressBar,
  Row,
  Screen,
  StatTile,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useAdAfterSet } from "@/lib/ads.ts";
import { plainText } from "@/lib/plain-text.ts";
import { useResult } from "@/lib/result.ts";
import { useSettings } from "@/lib/settings.ts";
import { askAt, useSignupStatus } from "@/lib/signup.ts";
import { useTheme } from "@/lib/theme.tsx";

/**
 * Encouraging, never shaming: what went well first (a hero with the score ring, confetti only for
 * a strong set), then a clear next step.
 */
export default function ResultScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const { session, summary } = useResult();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  useAdAfterSet();

  useEffect(() => {
    // Home, progress and revision counts changed.
    queryClient.invalidateQueries().catch(() => undefined);
  }, [queryClient]);

  // A streak of 3+ days is worth saving: a good moment to ask a guest (at most once a day).
  const signup = useSignupStatus();
  const streak = summary?.streak ?? 0;
  useEffect(() => {
    if (streak < 3 || !signup.data) return;
    const timer = setTimeout(() => askAt(signup.data, "STREAK", streak), 1500);
    return () => clearTimeout(timer);
  }, [streak, signup.data]);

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
  const accuracy = (summary?.correct ?? right) / Math.max(1, reached);
  const great = accuracy >= 0.8 && (summary?.correct ?? right) > 0;

  return (
    <Screen edges={["top", "bottom"]}>
      <HeroCard style={{ marginTop: space[4], paddingVertical: space[6] }}>
        {great ? <Confetti height={260} /> : null}
        <Row style={{ gap: space[5] }}>
          <ScoreRing value={accuracy} label={t("accuracy")} />
          <View style={{ flex: 1, gap: space[1] }}>
            <Text variant="caption" weight="semibold" style={{ opacity: 0.85 }}>
              {t("resultTitle")}
            </Text>
            <Text variant="title" weight="bold">
              {t(great ? "resultGreat" : accuracy >= 0.5 ? "resultGood" : "resultKeepGoing")}
            </Text>
            <Text variant="caption" numberOfLines={2} style={{ opacity: 0.85 }}>
              {session.title}
            </Text>
          </View>
        </Row>
      </HeroCard>

      <Row style={{ alignItems: "stretch", gap: space[3] }}>
        <StatTile
          value={summary?.correct ?? right}
          label={t("correct")}
          icon="checkmark-circle"
          tone="good"
        />
        <StatTile
          value={summary?.wrong ?? wrongCount}
          label={t("wrong")}
          icon="close-circle"
          tone="bad"
        />
        <StatTile
          value={summary?.skipped ?? skipped}
          label={t("skipped")}
          icon="remove-circle"
          tone="neutral"
        />
      </Row>

      {summary ? (
        <Card>
          <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <Chip tone="accent" icon="sparkles" label={t("points", { n: summary.points })} />
            <Chip tone="highlight" icon="flame" label={t("streakDays", { n: summary.streak })} />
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
        onPress={() => router.replace("/(tabs)")}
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
