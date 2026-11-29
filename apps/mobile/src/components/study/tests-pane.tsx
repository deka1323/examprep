import { Ionicons } from "@expo/vector-icons";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, Card, Chip, Loading, Message, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { useMock } from "@/lib/mock.ts";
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

/**
 * Mock tests in the real exam pattern, for one paper or all the student's papers: open now
 * first, then upcoming, then past. Each mock is always one exam's real pattern.
 */
export function TestsPane({
  paperIds,
  labels,
}: {
  paperIds: string[];
  /** Exam label per paper id, shown on each test when several exams are listed. */
  labels: Record<string, string>;
}) {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const inProgress = useMock((s) => s.current);
  const [problem, setProblem] = useState<{ testId: string; key: Key } | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const queries = useQueries({
    queries: paperIds.map((paperId) => ({
      queryKey: ["tests", paperId],
      queryFn: async () =>
        (await api<TestListItem[]>(`/papers/${paperId}/tests`)).map((test) => ({
          ...test,
          paperId,
        })),
      refetchInterval: 60_000,
      staleTime: 0,
    })),
  });
  const failed = queries.find((q) => q.isError);
  const pending = queries.some((q) => q.isPending);
  const all = queries
    .flatMap((q) => q.data ?? [])
    .sort((a, b) => Date.parse(b.opensAt) - Date.parse(a.opensAt));
  const tests = { data: queries.every((q) => q.data) ? all : pending ? undefined : all };
  const title = (test: TestListItem) =>
    lang === "as" && test.titleAs ? test.titleAs : test.titleEn;

  async function start(test: TestListItem) {
    setStarting(test.id);
    setProblem(null);
    const issue = await startTest(test.id);
    setStarting(null);
    if (issue) setProblem({ testId: test.id, key: PROBLEM[issue] });
  }

  const groups: Array<{ key: Key; items: Array<TestListItem & { paperId: string }> }> = [
    { key: "liveNow", items: tests.data?.filter((x) => x.phase === "live") ?? [] },
    { key: "upcoming", items: (tests.data?.filter((x) => x.phase === "upcoming") ?? []).reverse() },
    {
      key: "past",
      items: tests.data?.filter((x) => x.phase === "closed" || x.phase === "results") ?? [],
    },
  ];

  function card(test: TestListItem & { paperId: string }) {
    const mine = test.myAttempt;
    const live = test.phase === "live";
    return (
      <Card key={test.id}>
        <Row style={{ alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 2 }}>
            {paperIds.length > 1 && labels[test.paperId] ? (
              <Text variant="caption" weight="semibold" color={c.accent}>
                {labels[test.paperId]}
              </Text>
            ) : null}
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
    <View style={{ gap: space[4] }}>
      <Text variant="caption" color={c.textMuted}>
        {t("testsHint")}
      </Text>
      {pending ? <Loading /> : null}
      {failed ? (
        <Message
          icon={failed.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={failed.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => failed.refetch()}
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
    </View>
  );
}
