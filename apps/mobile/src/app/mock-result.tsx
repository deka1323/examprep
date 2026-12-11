import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { QuestionView, textsFor } from "@/components/question-view.tsx";
import { ShareButton } from "@/components/share-card.tsx";
import {
  Button,
  Card,
  Chip,
  IconButton,
  Loading,
  Message,
  ProgressBar,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useAdAfterSet } from "@/lib/ads.ts";
import { api } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { plainText } from "@/lib/plain-text.ts";
import { useSettings } from "@/lib/settings.ts";
import { askAt, useSignupStatus } from "@/lib/signup.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { TestResultView } from "@/lib/types.ts";

/** Score at once; solutions when the window closes; rank, percentile and analysis with results. */
export default function MockResult() {
  const { c, space } = useTheme();
  const { t, lang, pick } = useT();
  const settings = useSettings();
  const paperId = usePrimaryPaper();
  const { attemptId } = useLocalSearchParams<{ attemptId: string }>();
  const [open, setOpen] = useState<string | null>(null);
  useAdAfterSet();
  const result = useQuery({
    queryKey: ["test-attempt", attemptId],
    queryFn: () => api<TestResultView>(`/test-attempts/${attemptId}`),
    // Ranks and solutions appear when the window closes: always ask again when opened.
    staleTime: 0,
    // While ranks are pending, look again now and then.
    refetchInterval: (query) => (query.state.data?.rank ? false : 60_000),
  });
  const data = result.data;

  // A good moment to ask a guest to save their score (at most once a day; after any ad).
  const signup = useSignupStatus();
  const loaded = Boolean(data);
  useEffect(() => {
    if (!loaded || !signup.data) return;
    const timer = setTimeout(() => askAt(signup.data, "TEST_RESULT"), 1500);
    return () => clearTimeout(timer);
  }, [loaded, signup.data]);

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton
          icon="chevron-back"
          label={t("close")}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/tests"))}
        />
        <Text variant="heading" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
          {data ? (lang === "as" && data.test.titleAs ? data.test.titleAs : data.test.titleEn) : ""}
        </Text>
      </Row>
      {result.isPending ? <Loading /> : null}
      {result.isError ? (
        <Message
          title={t("somethingWrong")}
          action={t("retry")}
          onAction={() => result.refetch()}
        />
      ) : null}
      {data ? (
        <>
          <Card style={{ alignItems: "center", paddingVertical: space[6] }}>
            <Text variant="display" weight="bold">
              {t("scoreOf", { score: data.score, total: data.test.totalMarks })}
            </Text>
            <Row>
              <Chip label={`${t("correct")} ${data.correct}`} tone="good" />
              <Chip label={`${t("wrong")} ${data.wrong}`} tone="bad" />
              <Chip label={`${t("skipped")} ${data.skipped}`} />
            </Row>
            {data.rank ? (
              <View style={{ alignItems: "center", gap: 2, marginTop: space[2] }}>
                <Text variant="title" weight="bold" color={c.accent}>
                  {t("rankOf", { rank: data.rank.rank, of: data.rank.of })}
                </Text>
                {data.rank.of > 1 ? (
                  <Text color={c.textMuted}>{t("percentile", { p: data.rank.percentile })}</Text>
                ) : null}
                {data.rank.districtRank ? (
                  <Text color={c.textMuted}>
                    {t("districtRank", { rank: data.rank.districtRank })}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text
                variant="caption"
                color={c.textMuted}
                style={{ textAlign: "center", marginTop: space[2] }}
              >
                {data.test.phase === "live"
                  ? t("ranksAt", { date: when(data.test.closesAt, lang) })
                  : t("ranksSoon", { date: when(data.test.resultsAt, lang) })}
              </Text>
            )}
          </Card>
          <ShareButton
            data={{
              kind: "test",
              title: lang === "as" && data.test.titleAs ? data.test.titleAs : data.test.titleEn,
              score: data.score,
              total: data.test.totalMarks,
              rank: data.rank,
            }}
          />

          {data.sections.length ? (
            <Card>
              <Text variant="label" weight="semibold" color={c.textMuted}>
                {t("sections")}
              </Text>
              {data.sections.map((s) => (
                <View key={s.sectionId} style={{ gap: space[1], paddingVertical: space[1] }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Text weight="medium">{pick({ nameEn: s.titleEn, nameAs: s.titleAs })}</Text>
                    <Text weight="semibold">{`${s.score} / ${s.maxScore}`}</Text>
                  </Row>
                  <ProgressBar value={Math.max(0, s.score) / Math.max(1, s.maxScore)} />
                  <Text variant="caption" color={c.textMuted}>
                    {`${t("correct")} ${s.correct} · ${t("wrong")} ${s.wrong} · ${t("skipped")} ${s.skipped}`}
                  </Text>
                </View>
              ))}
            </Card>
          ) : null}

          {data.weakTopics.length && paperId ? (
            <Card>
              <Text variant="label" weight="semibold" color={c.textMuted}>
                {t("weakTopics")}
              </Text>
              <Row style={{ flexWrap: "wrap" }}>
                {data.weakTopics.map((topic) => (
                  <Chip
                    key={topic.id}
                    label={pick(topic)}
                    tone="warn"
                    onPress={() =>
                      router.push({
                        pathname: "/practice-setup",
                        params: { paperId, topicId: topic.id, title: pick(topic) },
                      })
                    }
                  />
                ))}
              </Row>
            </Card>
          ) : null}

          {data.solutions ? (
            <>
              <Text variant="heading" weight="semibold">
                {t("solutions")}
              </Text>
              {data.solutions.map((q, index) => {
                const status = q.selectedOption == null ? "skip" : q.isCorrect ? "right" : "wrong";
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
                          selected={q.selectedOption}
                          revealed
                          onSelect={() => undefined}
                        />
                      </View>
                    ) : null}
                  </Card>
                );
              })}
            </>
          ) : null}
          <Button title={t("backHome")} variant="ghost" onPress={() => router.replace("/(tabs)")} />
        </>
      ) : null}
    </Screen>
  );
}
