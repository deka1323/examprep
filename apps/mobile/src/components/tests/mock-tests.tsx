import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState, type ComponentProps } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { IconTile } from "@/components/feature-tile.tsx";
import { Rise } from "@/components/motion.tsx";
import {
  Chip,
  Loading,
  Message,
  PressableScale,
  ProgressBar,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { Offline } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { useMock } from "@/lib/mock.ts";
import { sortTests, testFinished, testPercent, testsQuery } from "@/lib/papers.ts";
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

/**
 * Mock tests of one exam in its real pattern: how the student is doing, filters (open now,
 * coming up, completed) and a slim card per test with one clear action.
 */
export function MockTests({ paperId }: { paperId: string }) {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const inProgress = useMock((s) => s.current);
  const [filter, setFilter] = useState<Filter>("all");
  const [problem, setProblem] = useState<{ testId: string; key: Key } | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const tests = useQuery(testsQuery(paperId));

  async function start(test: TestListItem) {
    setStarting(test.id);
    setProblem(null);
    const issue = await startTest(test.id);
    setStarting(null);
    if (issue) setProblem({ testId: test.id, key: PROBLEM[issue] });
  }

  const all = tests.data ?? [];
  const { live, upcoming, done, rest, best } = sortTests(all);
  const lists: Record<Filter, TestListItem[]> = {
    all: [...live, ...upcoming, ...done, ...rest],
    live,
    upcoming,
    done,
  };
  const filters: Array<{ value: Filter; label: string; n: number }> = [
    { value: "all", label: t("filterAll"), n: all.length },
    { value: "live", label: t("mocksOpenNow"), n: live.length },
    { value: "upcoming", label: t("upcoming"), n: upcoming.length },
    { value: "done", label: t("filterDone"), n: done.length },
  ];

  if (tests.isPending) return <Loading />;
  if (tests.isError && !tests.data)
    return (
      <Message
        icon={tests.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
        title={tests.error instanceof Offline ? t("offline") : t("somethingWrong")}
        action={t("retry")}
        onAction={() => tests.refetch()}
      />
    );
  if (all.length === 0)
    return (
      <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[6] }}>
        <IconTile art="stopwatch" color="violet" size={72} />
        <Text color={c.textMuted} style={{ textAlign: "center" }}>
          {t("noTests")}
        </Text>
      </View>
    );

  const stats = [
    { value: String(live.length), label: t("mocksOpenNow") },
    { value: String(done.length), label: t("mocksTaken") },
    { value: done.length ? `${Math.round(best)}%` : "–", label: t("mocksBest") },
  ];
  return (
    <View style={{ gap: space[3] }}>
      <Row
        style={{
          gap: 0,
          paddingVertical: space[2],
          borderRadius: radius.lg,
          backgroundColor: c.surface,
          borderWidth: 1,
          borderColor: c.border,
          boxShadow: shadow.sm,
        }}
      >
        {stats.map((s, i) => (
          <View
            key={s.label}
            style={{
              flex: 1,
              alignItems: "center",
              borderLeftWidth: i ? 1 : 0,
              borderLeftColor: c.border,
            }}
          >
            <Text weight="bold" style={{ fontVariant: ["tabular-nums"] }}>
              {s.value}
            </Text>
            <Text variant="caption" color={c.textMuted} numberOfLines={1}>
              {s.label}
            </Text>
          </View>
        ))}
      </Row>

      {all.length > 1 ? (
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
      ) : null}

      {lists[filter].length === 0 ? (
        <Text color={c.textMuted} style={{ textAlign: "center", paddingVertical: space[6] }}>
          {t("mocksEmptyFilter")}
        </Text>
      ) : null}
      <View key={filter} style={{ gap: space[2] + 2 }}>
        {lists[filter].map((test, i) => (
          <Rise key={test.id} index={i + 1}>
            <TestCard
              test={test}
              resuming={inProgress?.testId === test.id}
              starting={starting === test.id}
              problem={problem?.testId === test.id ? problem.key : null}
              onStart={() => void start(test)}
            />
          </Rise>
        ))}
      </View>
    </View>
  );
}

/** One test: its state, name and size on the left, the one thing to do with it on the right. */
function TestCard({
  test,
  resuming,
  starting,
  problem,
  onStart,
}: {
  test: TestListItem;
  resuming: boolean;
  starting: boolean;
  problem: Key | null;
  onStart: () => void;
}) {
  const { c, space, radius, shadow } = useTheme();
  const { t, lang } = useT();
  const mine = test.myAttempt;
  const completed = testFinished(test);
  const open = test.phase === "live" && !completed;
  const upcoming = test.phase === "upcoming" && !completed;
  const state = completed
    ? { icon: "checkmark-circle" as const, label: t("filterDone"), fg: c.correct }
    : open
      ? { icon: null, label: t("closesOn", { date: when(test.closesAt, lang) }), fg: c.accent }
      : upcoming
        ? {
            icon: "time" as const,
            label: t("opensOn", { date: when(test.opensAt, lang) }),
            fg: c.caution,
          }
        : { icon: "lock-closed" as const, label: t("missed"), fg: c.textMuted };
  const title = lang === "as" && test.titleAs ? test.titleAs : test.titleEn;
  return (
    <View
      style={{
        gap: space[2],
        padding: space[3],
        borderRadius: radius.lg,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: open ? c.accent : c.border,
        boxShadow: shadow.sm,
      }}
    >
      <Row style={{ gap: space[3] }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Row style={{ gap: 5 }}>
            {state.icon ? (
              <Ionicons name={state.icon} size={13} color={state.fg} />
            ) : (
              <LiveDot color={state.fg} />
            )}
            <Text
              variant="caption"
              weight="semibold"
              color={state.fg}
              numberOfLines={1}
              style={{ flexShrink: 1, fontSize: 12 }}
            >
              {state.label}
            </Text>
          </Row>
          <Text weight="bold" numberOfLines={2} style={{ lineHeight: 21 }}>
            {title}
          </Text>
          <Text variant="caption" color={c.textMuted}>
            {[
              t("metaQs", { n: test.questionCount }),
              t("metaMarks", { n: test.totalMarks }),
              t("metaMin", { n: test.durationMinutes }),
            ].join(" · ")}
            {test.isFree && !completed ? (
              <Text variant="caption" weight="bold" color={c.correct}>
                {` · ${t("free")}`}
              </Text>
            ) : null}
          </Text>
        </View>
        {completed && mine ? (
          <SmallButton
            title={t("mockResult")}
            label={`${t("viewResult")}: ${title}`}
            icon="stats-chart"
            onPress={() =>
              router.push({ pathname: "/mock-result", params: { attemptId: mine.id } })
            }
          />
        ) : open && test.locked ? (
          <SmallButton
            title={t("upgrade")}
            label={`${t("upgrade")}: ${title}`}
            icon="lock-open"
            onPress={() => showPro("MOCK_TESTS")}
          />
        ) : open ? (
          <SmallButton
            primary
            title={mine || resuming ? t("mockContinue") : t("mockStart")}
            label={`${mine || resuming ? t("continueTest") : t("startTest")}: ${title}`}
            icon="play"
            loading={starting}
            onPress={onStart}
          />
        ) : null}
      </Row>
      {completed && mine ? (
        <Row style={{ gap: space[2] }}>
          <View style={{ flex: 1 }}>
            <ProgressBar value={testPercent(test) / 100} height={5} color={c.correct} />
          </View>
          <Text variant="caption" weight="semibold">
            {t("mockScore", { score: mine.score, total: test.totalMarks })}
          </Text>
        </Row>
      ) : null}
      {problem ? (
        <Row>
          <Ionicons name="information-circle-outline" size={18} color={c.caution} />
          <Text variant="caption" color={c.caution} style={{ flex: 1 }}>
            {t(problem)}
          </Text>
          {problem === "signInForTests" ? (
            <SmallButton
              title={t("signIn")}
              label={t("signIn")}
              onPress={() => router.push("/sign-in")}
            />
          ) : null}
        </Row>
      ) : null}
    </View>
  );
}

/** A pill button that sits at the end of a row. */
function SmallButton({
  title,
  label,
  icon,
  primary,
  loading,
  onPress,
}: {
  title: string;
  label: string;
  icon?: IconName;
  primary?: boolean;
  loading?: boolean;
  onPress: () => void;
}) {
  const { c, space, radius } = useTheme();
  const fg = primary ? c.onAccent : c.onAccentSoft;
  return (
    <PressableScale
      onPress={onPress}
      disabled={loading}
      haptics="light"
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        minHeight: 40,
        minWidth: 84,
        paddingHorizontal: space[3],
        borderRadius: radius.pill,
        backgroundColor: primary ? c.accent : c.accentSoft,
      }}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={14} color={fg} /> : null}
          <Text variant="label" weight="bold" color={fg}>
            {title}
          </Text>
        </>
      )}
    </PressableScale>
  );
}
