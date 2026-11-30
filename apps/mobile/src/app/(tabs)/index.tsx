import { Ionicons } from "@expo/vector-icons";
import { FlashList } from "@shopify/flash-list";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";
import type { CategoryColor } from "@examprep/ui-tokens";

import { ExamChips } from "@/components/exam-chips.tsx";
import { FeedCard } from "@/components/feed-card.tsx";
import { Sheet } from "@/components/sheet.tsx";
import { HomeHero } from "@/components/home-hero.tsx";
import {
  Button,
  Card,
  Chip,
  IconBadge,
  Loading,
  Message,
  PressableScale,
  ProgressBar,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, ApiError, Offline, PaymentRequired } from "@/lib/api.ts";
import { useMyExams } from "@/lib/exams.ts";
import { activeFilterCount, feedRequest, useFeed } from "@/lib/feed.ts";
import { refreshPack } from "@/lib/pack.ts";
import { useSession } from "@/lib/session.ts";
import { useSettings } from "@/lib/settings.ts";
import { startDailyQuiz, startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { FeedItem, FeedPage, Home } from "@/lib/types.ts";

const GOALS = [10, 20, 30, 50, 100];
const BREAK_AFTER_MS = 40 * 60 * 1000;
const REASONS = [
  "WRONG_ANSWER",
  "WRONG_EXPLANATION",
  "TYPO",
  "UNCLEAR",
  "TRANSLATION",
  "OUTDATED",
  "OTHER",
] as const;

type Row =
  | { type: "question"; key: string; item: FeedItem }
  | { type: "goal"; key: string }
  | { type: "break"; key: string };

function GoalRing({ done, goal }: { done: number; goal: number }) {
  const { c } = useTheme();
  const r = 16;
  const circumference = 2 * Math.PI * r;
  const share = Math.min(1, done / Math.max(1, goal));
  return (
    <View style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
      <Svg width={40} height={40} style={{ position: "absolute" }}>
        <Circle cx={20} cy={20} r={r} stroke={c.surfaceMuted} strokeWidth={4} fill="none" />
        <Circle
          cx={20}
          cy={20}
          r={r}
          stroke={share >= 1 ? c.correct : c.accent}
          strokeWidth={4}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference * share} ${circumference}`}
          transform="rotate(-90 20 20)"
        />
      </Svg>
      <Text variant="caption" weight="bold" style={{ fontSize: 11 }}>
        {String(done)}
      </Text>
    </View>
  );
}

/** A shortcut tile: an icon on its own tinted square, a label under it, an optional count. */
function Shortcut({
  icon,
  label,
  onPress,
  tint,
  badge,
  done,
}: {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  tint: CategoryColor;
  badge?: number;
  /** Already done today: shown with a check, muted. */
  done?: boolean;
}) {
  const { c, radius } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      style={{ width: 76, alignItems: "center", gap: 6 }}
    >
      <View
        style={{
          width: 60,
          height: 60,
          borderRadius: radius.lg,
          backgroundColor: done ? c.surfaceMuted : tint.soft,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons
          name={done ? "checkmark-circle" : icon}
          size={26}
          color={done ? c.textMuted : tint.onSoft}
        />
        {badge ? (
          <View
            style={{
              position: "absolute",
              right: -6,
              top: -6,
              minWidth: 22,
              height: 22,
              borderRadius: 11,
              paddingHorizontal: 5,
              backgroundColor: c.wrong,
              borderWidth: 2,
              borderColor: c.background,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text variant="caption" weight="bold" color={c.surface} style={{ fontSize: 11 }}>
              {String(badge)}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        variant="caption"
        weight="semibold"
        numberOfLines={1}
        color={done ? c.textMuted : c.text}
        style={{ fontSize: 12 }}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

/**
 * Home: a feed of questions from all the student's exams, answered right in the card. The top
 * bar keeps the exams, streak and today's goal in view; the hero greets, shows the goal, streak
 * and exam countdown, and offers one next step; the shortcut row holds the daily quiz, revision,
 * mocks and a workout; chips narrow the feed in one tap.
 */
export default function HomeScreen() {
  const { c, space, radius, palette } = useTheme();
  const { t, pick } = useT();
  const exams = useMyExams();
  const filters = useFeed((s) => s.filters);
  const setFilters = useFeed((s) => s.setFilters);
  const answers = useFeed((s) => s.answers);
  const breakShown = useFeed((s) => s.breakShown);
  const sessionStartedAt = useFeed((s) => s.sessionStartedAt);
  const dismissBreak = useFeed((s) => s.dismissBreak);
  const dailyGoal = useSettings((s) => s.dailyGoal);
  const updateSettings = useSettings((s) => s.update);
  const packSize = useSettings((s) => s.packSize);
  const current = useSession((s) => s.current);
  const [reporting, setReporting] = useState<string | null>(null);
  const [reported, setReported] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [now, setNow] = useState(Date.now());

  const home = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/home") });
  const primary = exams.papers.find((p) => p.isPrimary) ?? exams.papers[0] ?? null;
  const scopeKey = filters.paperIds?.join(",") ?? "all";

  // Keep questions on the phone for when there is no connection.
  useEffect(() => {
    if (primary?.id) refreshPack(primary.id, packSize).catch(() => undefined);
  }, [primary?.id, packSize]);

  // The "take a break" card checks the clock once a minute.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const loaded = useRef<string[]>([]);
  const feed = useInfiniteQuery({
    queryKey: ["feed", scopeKey, filters, exams.ids.join(",")],
    enabled: exams.ids.length > 0,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<FeedPage>("/feed", {
        method: "POST",
        body: feedRequest(filters, pageParam === 0 ? [] : loaded.current),
      }),
    getNextPageParam: (last, pages) => (last.items.length > 0 ? pages.length : undefined),
    staleTime: 10 * 60 * 1000,
  });

  const items = useMemo(() => {
    const seen = new Set<string>();
    return (feed.data?.pages ?? [])
      .flatMap((p) => p.items)
      .filter((item) => (seen.has(item.question.id) ? false : (seen.add(item.question.id), true)));
  }, [feed.data]);
  loaded.current = items.map((i) => i.question.id);
  const papers = feed.data?.pages[0]?.papers ?? [];

  // Answers given since the home numbers were fetched (the server already counts older ones).
  const answeredToday =
    (home.data?.today.answered ?? 0) +
    Object.values(answers).filter((a) => a.at > home.dataUpdatedAt).length;
  const goal = home.data?.today.goal ?? dailyGoal;
  const streak = home.data?.streak.current ?? 0;
  const nearest = papers
    .filter((p) => p.daysLeft !== null && p.daysLeft >= 0)
    .sort((a, b) => a.daysLeft! - b.daysLeft!)[0];
  const labels = Object.fromEntries(exams.papers.map((p) => [p.id, p.label]));
  const showBreak = !breakShown && now - sessionStartedAt > BREAK_AFTER_MS;

  const rows: Row[] = [];
  items.forEach((item, index) => {
    rows.push({ type: "question", key: item.question.id, item });
    if (index === 5) rows.push({ type: "goal", key: "goal" });
    if (index === 11 && showBreak) rows.push({ type: "break", key: "break" });
  });

  const limitHit = feed.error instanceof PaymentRequired;
  const noExams =
    (!exams.loading && exams.ids.length === 0) ||
    (feed.error instanceof ApiError && feed.error.code === "NO_EXAMS");
  const filterCount = activeFilterCount(filters);

  async function report(reason: (typeof REASONS)[number]) {
    const id = reporting;
    setReporting(null);
    if (!id) return;
    await api(`/questions/${id}/report`, {
      method: "POST",
      body: { reason, language: useSettings.getState().questionLanguage === "as" ? "AS" : "EN" },
    }).catch(() => undefined);
    setReported(true);
    setTimeout(() => setReported(false), 2500);
  }

  const dailyOpen = Boolean(home.data?.dailyQuiz && home.data.paper && !home.data.dailyQuiz.done);
  async function startDaily() {
    if (!home.data?.paper || home.data.dailyQuiz?.done || starting) return;
    setStarting(true);
    try {
      await startDailyQuiz(home.data.paper.id, t("dailyQuiz"));
    } finally {
      setStarting(false);
    }
  }
  // One clear next step: finish the open set, else today's quiz, else practice.
  const action = current
    ? {
        title: t("continue"),
        subtitle: `${t("continueCard")} · ${current.title}`,
        icon: "play" as const,
        onPress: () => router.push("/session"),
      }
    : dailyOpen
      ? {
          title: t("homeStartDaily"),
          icon: "sunny" as const,
          onPress: () => void startDaily(),
          loading: starting,
        }
      : {
          title: t("homePractise"),
          icon: "book" as const,
          onPress: () => router.push("/(tabs)/study"),
        };

  const header = (
    <View style={{ gap: space[4], paddingBottom: space[3] }}>
      <HomeHero
        answered={answeredToday}
        goal={goal}
        streak={streak}
        exam={
          nearest
            ? {
                label: labels[nearest.id] ?? pick(nearest.exam),
                daysLeft: nearest.daysLeft!,
                onPress: () => router.push("/exam-info"),
              }
            : null
        }
        action={action}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[1], paddingTop: space[1] }}
      >
        {home.data?.dailyQuiz && home.data.paper ? (
          <Shortcut
            icon="sunny"
            label={t("storyDaily")}
            tint={palette.amber}
            done={home.data.dailyQuiz.done}
            onPress={() => void startDaily()}
          />
        ) : null}
        <Shortcut
          icon="refresh"
          label={t("storyRevision")}
          tint={palette.indigo}
          badge={home.data?.revisionDue || undefined}
          onPress={() => void startRevision("due", t("storyRevision"))}
        />
        <Shortcut
          icon="clipboard"
          label={t("storyMocks")}
          tint={palette.violet}
          onPress={() => router.push("/(tabs)/study")}
        />
        <Shortcut
          icon="pulse"
          label={t("storyWorkout")}
          tint={palette.green}
          onPress={() => router.push("/(tabs)/fitness")}
        />
      </ScrollView>
      {reported ? (
        <Text variant="caption" color={c.correct}>
          {t("feedReported")}
        </Text>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.background }}>
      <View
        style={{
          paddingHorizontal: space[4],
          paddingTop: space[2],
          paddingBottom: space[2],
          gap: space[2],
        }}
      >
        <Row>
          <Pressable
            onPress={() => router.push("/my-exams")}
            accessibilityRole="button"
            style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
          >
            <Row style={{ gap: 4 }}>
              <Text variant="heading" weight="bold">
                {t("feedAllExams")}
              </Text>
              <Ionicons name="chevron-down" size={18} color={c.text} />
            </Row>
            <Text variant="caption" color={c.textMuted} numberOfLines={1}>
              {exams.papers.map((p) => p.label).join(" · ") || t("feedChooseExams")}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/(tabs)/me")}
            accessibilityRole="button"
            accessibilityLabel={t("streakDays", { n: streak })}
            style={{
              minHeight: 44,
              paddingHorizontal: space[2],
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Ionicons name="flame" size={20} color={streak > 0 ? c.caution : c.textMuted} />
            <Text weight="bold" color={streak > 0 ? c.caution : c.textMuted}>
              {String(streak)}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setGoalOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`${t("todayGoal")}: ${t("goalProgress", { n: answeredToday, goal })}`}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <GoalRing done={answeredToday} goal={goal} />
          </Pressable>
        </Row>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space[2], alignItems: "center" }}
        >
          <Pressable
            onPress={() => router.push("/feed-filter")}
            accessibilityRole="button"
            accessibilityLabel={t("feedFilter")}
            style={{
              minHeight: 40,
              paddingHorizontal: space[3],
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: filterCount ? c.accent : c.border,
              backgroundColor: c.surface,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Ionicons name="options-outline" size={16} color={filterCount ? c.accent : c.text} />
            <Text variant="caption" weight="semibold" color={filterCount ? c.accent : c.text}>
              {filterCount ? `${t("feedFilter")} · ${filterCount}` : t("feedFilter")}
            </Text>
          </Pressable>
          <ExamChips
            papers={exams.papers}
            value={filters.paperIds?.length === 1 ? filters.paperIds[0]! : null}
            onChange={(id) =>
              setFilters({ paperIds: id ? [id] : null, subjectId: null, topicIds: [] })
            }
          />
          {filters.topicIds.length || filters.subjectId ? (
            <Chip
              label={`${t("filterTopics")} ✕`}
              tone="warn"
              onPress={() => setFilters({ topicIds: [], subjectId: null })}
            />
          ) : null}
        </ScrollView>
      </View>

      {noExams ? (
        <View style={{ padding: space[4] }}>
          <Message
            icon="school-outline"
            title={t("feedChooseExams")}
            body={t("feedChooseExamsBody")}
            action={t("change")}
            onAction={() => router.push("/my-exams")}
          />
        </View>
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) =>
            row.type === "question" ? (row.item.question.optionCount === 4 ? "q4" : "q") : row.type
          }
          contentContainerStyle={{ padding: space[4], paddingBottom: space[12] }}
          ItemSeparatorComponent={() => <View style={{ height: space[3] }} />}
          ListHeaderComponent={header}
          onEndReached={() => {
            if (feed.hasNextPage && !feed.isFetchingNextPage && !feed.isError)
              void feed.fetchNextPage();
          }}
          onEndReachedThreshold={1.5}
          refreshing={feed.isRefetching && !feed.isFetchingNextPage}
          onRefresh={() => {
            void home.refetch();
            void feed.refetch();
          }}
          renderItem={({ item: row }) => {
            if (row.type === "question")
              return (
                <FeedCard
                  item={row.item}
                  paperLabels={labels}
                  paperCount={filters.paperIds?.length ?? exams.ids.length}
                  primaryPaperId={primary?.id ?? null}
                  onReport={setReporting}
                />
              );
            if (row.type === "goal") {
              const left = Math.max(0, goal - answeredToday);
              return (
                <Card elevation="md" style={{ gap: space[3] }}>
                  <Row>
                    <IconBadge icon={left === 0 ? "trophy" : "flag"} tone="highlight" />
                    <View style={{ flex: 1 }}>
                      <Text weight="bold">{t("feedGoalCard", { n: answeredToday, goal })}</Text>
                      <Text variant="caption" color={c.textMuted}>
                        {left === 0 ? t("feedGoalDone") : t("feedGoalLeft", { n: left })}
                      </Text>
                    </View>
                  </Row>
                  <ProgressBar
                    value={answeredToday / Math.max(1, goal)}
                    color={left === 0 ? c.correct : undefined}
                  />
                  <Button
                    title={t("feedChangeGoal")}
                    variant="ghost"
                    onPress={() => setGoalOpen(true)}
                    style={{ minHeight: 40 }}
                  />
                </Card>
              );
            }
            return (
              <Card
                elevation="flat"
                style={{ backgroundColor: c.correctSurface, borderColor: c.correctSurface }}
              >
                <Row style={{ alignItems: "flex-start" }}>
                  <IconBadge icon="walk" tone="good" />
                  <Text color={c.correct} style={{ flex: 1 }}>
                    {t("feedBreak")}
                  </Text>
                </Row>
                <Button title={t("feedBreakDone")} variant="secondary" onPress={dismissBreak} />
              </Card>
            );
          }}
          ListEmptyComponent={
            feed.isPending ? (
              <Loading />
            ) : feed.isError && !limitHit ? (
              <Message
                icon={
                  feed.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"
                }
                title={feed.error instanceof Offline ? t("offline") : t("somethingWrong")}
                action={t("retry")}
                onAction={() => feed.refetch()}
              />
            ) : limitHit ? null : (
              <Message title={t("feedEmpty")} icon="search-outline" />
            )
          }
          ListFooterComponent={
            feed.isFetchingNextPage ? (
              <Loading />
            ) : limitHit ? (
              <Message
                icon="lock-closed-outline"
                title={t("feedLimit")}
                action={t("upgrade")}
                onAction={() =>
                  router.push({ pathname: "/plans", params: { reason: "DAILY_LIMIT" } })
                }
              />
            ) : items.length > 0 && !feed.hasNextPage ? (
              <Text
                variant="caption"
                color={c.textMuted}
                style={{ textAlign: "center", padding: space[4] }}
              >
                {t("feedEnd")}
              </Text>
            ) : null
          }
        />
      )}

      <Sheet visible={reporting !== null} onClose={() => setReporting(null)}>
        <Text variant="heading" weight="semibold">
          {t("report")}
        </Text>
        {REASONS.map((reason) => (
          <Button
            key={reason}
            title={t(`reason${reason}` as Key)}
            variant="secondary"
            onPress={() => report(reason)}
          />
        ))}
      </Sheet>

      <Sheet visible={goalOpen} onClose={() => setGoalOpen(false)}>
        <Text variant="heading" weight="semibold">
          {t("chooseGoal")}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {GOALS.map((n) => (
            <Chip
              key={n}
              label={t("goalQuestions", { n })}
              selected={goal === n}
              onPress={() => {
                updateSettings({ dailyGoal: n });
                setGoalOpen(false);
                void home.refetch();
              }}
            />
          ))}
        </Row>
      </Sheet>
    </SafeAreaView>
  );
}
