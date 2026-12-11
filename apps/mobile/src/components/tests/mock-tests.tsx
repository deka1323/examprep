import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState, type ComponentProps } from "react";
import { ScrollView, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { IconTile } from "@/components/feature-tile.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import { Button, Chip, HeroCard, Loading, Message, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { useMock } from "@/lib/mock.ts";
import { startTest, type StartProblem } from "@/lib/start-test.ts";
import { showPro } from "@/lib/pro.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { TestListItem } from "@/lib/types.ts";

type IconName = ComponentProps<typeof Ionicons>["name"];
type Filter = "all" | "live" | "upcoming" | "done";

const PROBLEM: Record<StartProblem, Key> = {
  SIGN_IN: "signInForTests",
  TAKEN: "alreadyTaken",
  NOT_OPEN: "notOpen",
  LOCKED: "locked",
  OTHER: "somethingWrong",
};

/** A softly pulsing dot: this test is open right now. */
function LiveDot({ color }: { color: string }) {
  const reduced = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (!reduced) pulse.value = withRepeat(withTiming(0.35, { duration: 800 }), -1, true);
  }, [reduced, pulse]);
  const style = useAnimatedStyle(() => ({ opacity: pulse.value }));
  return (
    <Animated.View
      style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, style]}
    />
  );
}

function Meta({ icon, label }: { icon: IconName; label: string }) {
  const { c } = useTheme();
  return (
    <Row style={{ gap: 4 }}>
      <Ionicons name={icon} size={14} color={c.textMuted} />
      <Text variant="caption" color={c.textMuted}>
        {label}
      </Text>
    </Row>
  );
}

/**
 * Mock tests of one exam in its real pattern: a summary of how the student is doing, filters
 * (open now, coming up, completed) and a card per test with one clear action.
 */
export function MockTests({
  paperId,
  heading,
}: {
  paperId: string;
  /** The banner's title in place of "Mock tests" (the exam's name, when listing several). */
  heading?: string;
}) {
  const { c, space, radius, shadow, onHero } = useTheme();
  const { t, lang } = useT();
  const inProgress = useMock((s) => s.current);
  const [filter, setFilter] = useState<Filter>("all");
  const [problem, setProblem] = useState<{ testId: string; key: Key } | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const tests = useQuery({
    queryKey: ["tests", paperId],
    queryFn: () => api<TestListItem[]>(`/papers/${paperId}/tests`),
    refetchInterval: 60_000,
    staleTime: 0,
  });

  async function start(test: TestListItem) {
    setStarting(test.id);
    setProblem(null);
    const issue = await startTest(test.id);
    setStarting(null);
    if (issue) setProblem({ testId: test.id, key: PROBLEM[issue] });
  }

  const all = [...(tests.data ?? [])];
  const finished = (x: TestListItem) =>
    Boolean(x.myAttempt && x.myAttempt.status !== "IN_PROGRESS");
  const live = all.filter((x) => x.phase === "live" && !finished(x));
  const upcoming = all
    .filter((x) => x.phase === "upcoming")
    .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt));
  const done = all.filter(finished);
  const rest = all.filter((x) => !live.includes(x) && !upcoming.includes(x) && !done.includes(x));
  const lists: Record<Filter, TestListItem[]> = {
    all: [...live, ...upcoming, ...done, ...rest],
    live,
    upcoming,
    done,
  };
  const best = done.reduce(
    (top, x) => Math.max(top, (x.myAttempt!.score / Math.max(1, x.totalMarks)) * 100),
    0,
  );
  const title = (test: TestListItem) =>
    lang === "as" && test.titleAs ? test.titleAs : test.titleEn;

  const filters: Array<{ value: Filter; label: string; n: number }> = [
    { value: "all", label: t("filterAll"), n: all.length },
    { value: "live", label: t("mocksOpenNow"), n: live.length },
    { value: "upcoming", label: t("upcoming"), n: upcoming.length },
    { value: "done", label: t("filterDone"), n: done.length },
  ];

  function card(test: TestListItem, index: number) {
    const mine = test.myAttempt;
    const isLive = test.phase === "live";
    const completed = finished(test);
    const accent = completed
      ? c.correct
      : isLive
        ? c.accent
        : test.phase === "upcoming"
          ? c.caution
          : c.textMuted;
    return (
      <Rise key={test.id} index={index}>
        <View
          style={{
            borderRadius: radius.card,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: isLive && !completed ? c.accent : c.border,
            boxShadow: shadow.sm,
            padding: space[4],
            gap: space[3],
          }}
        >
          <Row style={{ gap: space[2] }}>
            <Row
              style={{
                gap: 6,
                paddingHorizontal: space[2],
                paddingVertical: 3,
                borderRadius: radius.pill,
                backgroundColor: completed
                  ? c.correctSurface
                  : isLive
                    ? c.accentSoft
                    : test.phase === "upcoming"
                      ? c.cautionSurface
                      : c.surfaceMuted,
              }}
            >
              {isLive && !completed ? (
                <LiveDot color={accent} />
              ) : (
                <Ionicons
                  name={
                    completed
                      ? "checkmark-circle"
                      : test.phase === "upcoming"
                        ? "time"
                        : "lock-closed"
                  }
                  size={12}
                  color={accent}
                />
              )}
              <Text variant="caption" weight="bold" color={accent} style={{ fontSize: 12 }}>
                {completed
                  ? t("filterDone")
                  : isLive
                    ? t("liveBadge")
                    : test.phase === "upcoming"
                      ? t("opensOn", { date: when(test.opensAt, lang) })
                      : t("missed")}
              </Text>
            </Row>
            <View style={{ flex: 1 }} />
            {test.isFree ? (
              <Chip label={t("free")} tone="good" />
            ) : test.locked ? (
              <Chip label={t("locked")} tone="warn" icon="lock-closed" />
            ) : null}
          </Row>

          <View style={{ gap: space[1] }}>
            <Text variant="heading" weight="bold">
              {title(test)}
            </Text>
            <Row style={{ gap: space[4], flexWrap: "wrap" }}>
              <Meta icon="help-circle-outline" label={t("metaQs", { n: test.questionCount })} />
              <Meta icon="ribbon-outline" label={t("metaMarks", { n: test.totalMarks })} />
              <Meta icon="time-outline" label={t("metaMin", { n: test.durationMinutes })} />
            </Row>
            {isLive && !completed ? (
              <Text variant="caption" color={c.textMuted}>
                {t("closesOn", { date: when(test.closesAt, lang) })}
              </Text>
            ) : null}
          </View>

          {completed && mine ? (
            <View style={{ gap: space[2] }}>
              <Row style={{ justifyContent: "space-between" }}>
                <Text variant="caption" weight="semibold">
                  {t("mockScore", { score: mine.score, total: test.totalMarks })}
                </Text>
                <Text variant="caption" weight="bold" color={c.correct}>
                  {`${Math.round((mine.score / Math.max(1, test.totalMarks)) * 100)}%`}
                </Text>
              </Row>
              <View
                style={{
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: c.surfaceMuted,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    width: `${Math.max(0, Math.min(100, (mine.score / Math.max(1, test.totalMarks)) * 100))}%`,
                    height: "100%",
                    backgroundColor: c.correct,
                    borderRadius: 3,
                  }}
                />
              </View>
              <Button
                title={t("viewResult")}
                icon="stats-chart"
                variant="secondary"
                onPress={() =>
                  router.push({ pathname: "/mock-result", params: { attemptId: mine.id } })
                }
              />
            </View>
          ) : null}
          {isLive && !completed && test.locked ? (
            <Button
              title={t("upgrade")}
              icon="lock-open"
              variant="secondary"
              onPress={() => showPro("MOCK_TESTS")}
            />
          ) : null}
          {isLive && !completed && !test.locked ? (
            <Button
              title={mine || inProgress?.testId === test.id ? t("continueTest") : t("startTest")}
              icon="play"
              loading={starting === test.id}
              onPress={() => void start(test)}
            />
          ) : null}
          {problem?.testId === test.id ? (
            <Row>
              <Ionicons name="information-circle-outline" size={18} color={c.caution} />
              <Text variant="caption" color={c.caution} style={{ flex: 1 }}>
                {t(problem.key)}
              </Text>
              {problem.key === "signInForTests" ? (
                <Button
                  title={t("signIn")}
                  variant="ghost"
                  onPress={() => router.push("/sign-in")}
                />
              ) : null}
            </Row>
          ) : null}
        </View>
      </Rise>
    );
  }

  return (
    <View style={{ gap: space[4] }}>
      <Rise index={0}>
        <HeroCard style={{ gap: space[3] }}>
          <Row style={{ gap: space[3], alignItems: "center" }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="heading" weight="bold">
                {heading ?? t("testsSegMocks")}
              </Text>
              <Text variant="caption" style={{ opacity: 0.9 }}>
                {t("testsHint")}
              </Text>
            </View>
            <Icon3D name="stopwatch" size={64} />
          </Row>
          <Row style={{ gap: space[2] }}>
            {[
              { value: String(done.length), label: t("mocksTaken") },
              { value: done.length ? `${Math.round(best)}%` : "–", label: t("mocksBest") },
              { value: String(live.length), label: t("mocksOpenNow") },
            ].map((s) => (
              <View
                key={s.label}
                style={{
                  flex: 1,
                  paddingVertical: space[2],
                  paddingHorizontal: space[3],
                  borderRadius: radius.md,
                  backgroundColor: "rgba(255,255,255,0.16)",
                  gap: 2,
                }}
              >
                <Text variant="title" weight="bold" color={onHero}>
                  {s.value}
                </Text>
                <Text variant="caption" color={onHero} style={{ opacity: 0.85 }} numberOfLines={1}>
                  {s.label}
                </Text>
              </View>
            ))}
          </Row>
        </HeroCard>
      </Rise>

      {all.length ? (
        <Rise index={1}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space[2] }}
          >
            {filters.map((f) => (
              <Chip
                key={f.value}
                label={f.n ? `${f.label} · ${f.n}` : f.label}
                selected={filter === f.value}
                onPress={() => setFilter(f.value)}
              />
            ))}
          </ScrollView>
        </Rise>
      ) : null}

      {tests.isPending ? <Loading /> : null}
      {tests.isError ? (
        <Message
          icon={tests.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={tests.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => tests.refetch()}
        />
      ) : null}
      {tests.data && lists[filter].length === 0 ? (
        <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[6] }}>
          <IconTile art="stopwatch" color="violet" size={72} />
          <Text color={c.textMuted} style={{ textAlign: "center" }}>
            {all.length ? t("mocksEmptyFilter") : t("noTests")}
          </Text>
        </View>
      ) : null}
      <View key={filter} style={{ gap: space[3] }}>
        {lists[filter].map(card)}
      </View>
    </View>
  );
}
