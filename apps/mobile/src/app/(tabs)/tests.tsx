import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, Card, Chip, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { useMock } from "@/lib/mock.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { startTest, type StartProblem } from "@/lib/start-test.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { TestListItem } from "@/lib/types.ts";

const PROBLEM: Record<StartProblem, Key> = {
  SIGN_IN: "signInForTests",
  TAKEN: "alreadyTaken",
  NOT_OPEN: "notOpen",
  LOCKED: "locked",
  OTHER: "somethingWrong",
};

/** Mock tests in the real exam pattern: open now first, then upcoming, then past. */
export default function TestsScreen() {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const paperId = usePrimaryPaper();
  const inProgress = useMock((s) => s.current);
  const [problem, setProblem] = useState<{ testId: string; key: Key } | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const tests = useQuery({
    queryKey: ["tests", paperId],
    queryFn: () => api<TestListItem[]>(`/papers/${paperId}/tests`),
    enabled: Boolean(paperId),
    refetchInterval: 60_000,
    staleTime: 0,
  });
  const title = (test: TestListItem) =>
    lang === "as" && test.titleAs ? test.titleAs : test.titleEn;

  async function start(test: TestListItem) {
    setStarting(test.id);
    setProblem(null);
    const issue = await startTest(test.id);
    setStarting(null);
    if (issue) setProblem({ testId: test.id, key: PROBLEM[issue] });
  }

  const groups: Array<{ key: Key; items: TestListItem[] }> = [
    { key: "liveNow", items: tests.data?.filter((x) => x.phase === "live") ?? [] },
    { key: "upcoming", items: (tests.data?.filter((x) => x.phase === "upcoming") ?? []).reverse() },
    {
      key: "past",
      items: tests.data?.filter((x) => x.phase === "closed" || x.phase === "results") ?? [],
    },
  ];

  function card(test: TestListItem) {
    const mine = test.myAttempt;
    const live = test.phase === "live";
    return (
      <Card key={test.id}>
        <Row style={{ alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text weight="semibold">{title(test)}</Text>
            <Text variant="caption" color={c.textMuted}>
              {t("testMeta", {
                q: test.questionCount,
                m: test.totalMarks,
                min: test.durationMinutes,
              })}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {test.phase === "upcoming"
                ? t("opensOn", { date: when(test.opensAt, lang) })
                : live
                  ? t("closesOn", { date: when(test.closesAt, lang) })
                  : ""}
            </Text>
          </View>
          {test.isFree ? (
            <Chip label={t("free")} tone="good" />
          ) : test.locked ? (
            <Chip
              label={`${t("locked")} · ${t("upgrade")}`}
              tone="warn"
              onPress={() => router.push({ pathname: "/plans", params: { reason: "LOCKED" } })}
            />
          ) : null}
        </Row>
        {live && !test.locked && (!mine || mine.status === "IN_PROGRESS") ? (
          <Button
            title={mine || inProgress?.testId === test.id ? t("continueTest") : t("startTest")}
            icon="play"
            loading={starting === test.id}
            onPress={() => start(test)}
          />
        ) : null}
        {mine && mine.status !== "IN_PROGRESS" ? (
          <Button
            title={`${t("viewResult")} · ${mine.score}`}
            variant="secondary"
            onPress={() =>
              router.push({ pathname: "/mock-result", params: { attemptId: mine.id } })
            }
          />
        ) : null}
        {!mine && (test.phase === "closed" || test.phase === "results") ? (
          <Text variant="caption" color={c.textMuted}>
            {t("missed")}
          </Text>
        ) : null}
        {problem?.testId === test.id ? (
          <Row>
            <Ionicons name="information-circle-outline" size={18} color={c.caution} />
            <Text variant="caption" color={c.caution} style={{ flex: 1 }}>
              {t(problem.key)}
            </Text>
            {problem.key === "signInForTests" ? (
              <Button title={t("signIn")} variant="ghost" onPress={() => router.push("/sign-in")} />
            ) : null}
          </Row>
        ) : null}
      </Card>
    );
  }

  return (
    <Screen>
      <View style={{ gap: 2, marginTop: space[2] }}>
        <Text variant="title" weight="bold">
          {t("testsTitle")}
        </Text>
        <Text variant="caption" color={c.textMuted}>
          {t("testsHint")}
        </Text>
      </View>
      {!paperId ? (
        <Message
          title={t("noPaper")}
          action={t("change")}
          onAction={() => router.push("/onboarding")}
        />
      ) : null}
      {tests.isPending && paperId ? <Loading /> : null}
      {tests.isError ? (
        <Message
          icon={tests.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={tests.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => tests.refetch()}
        />
      ) : null}
      {tests.data?.length === 0 ? (
        <Message title={t("noTests")} icon="document-text-outline" />
      ) : null}
      {groups
        .filter((g) => g.items.length)
        .map((group) => (
          <View key={group.key} style={{ gap: space[3] }}>
            <Text variant="heading" weight="semibold">
              {t(group.key)}
            </Text>
            {group.items.map(card)}
          </View>
        ))}
    </Screen>
  );
}
