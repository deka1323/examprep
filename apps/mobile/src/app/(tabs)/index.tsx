import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Backdrop } from "@/components/backdrop.tsx";
import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { SignupCard } from "@/components/signup.tsx";
import { FeatureShortcut } from "@/components/feature-tile.tsx";
import { AdBanner } from "@/components/ad-banner.tsx";
import { ProBadge } from "@/components/pro-badge.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise, useMinute } from "@/components/motion.tsx";
import {
  Avatar,
  Gradient,
  HeroCard,
  PressableScale,
  ProgressBar,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { useDaily } from "@/lib/daily.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { useMock } from "@/lib/mock.ts";
import { refreshPack } from "@/lib/pack.ts";
import { usePlan } from "@/lib/pro.ts";
import { useSession } from "@/lib/session.ts";
import { useSettings } from "@/lib/settings.ts";
import { startDailyPractice } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Home, Me } from "@/lib/types.ts";

import welcomePng from "../../../assets/brand/welcome-illustration.webp";

const QUOTES: Key[] = [
  "quote1",
  "quote2",
  "quote3",
  "quote4",
  "quote5",
  "quote6",
  "quote7",
  "quote8",
];

function greetingKey(hour: number) {
  if (hour < 12) return "greetMorning" as const;
  if (hour < 17) return "greetAfternoon" as const;
  return "greetEvening" as const;
}

/** The same thought all day, a new one each day. */
function quoteOfDay(now: number): Key {
  const day = Math.floor((now + 5.5 * 3600_000) / 86_400_000);
  return QUOTES[day % QUOTES.length]!;
}

/**
 * Sizes for the space Home has, so everything fits without scrolling: tighter on short phones,
 * roomier on tall ones. Each step leaves room for the sign-up row and the ad. (Large system
 * text can still scroll.)
 */
function fitFor(height: number) {
  if (height < 632) return { tight: true, pad: 6, gap: 6, icon: 34, tile: 76, grid: 200 };
  if (height < 670) return { tight: false, pad: 10, gap: 10, icon: 42, tile: 92, grid: 260 };
  if (height < 745) return { tight: false, pad: 12, gap: 12, icon: 46, tile: 100, grid: 290 };
  return { tight: false, pad: 14, gap: 16, icon: 56, tile: 116, grid: 330 };
}

/**
 * Home, on one screen: a greeting and the exam, today's practice, progress, and the six
 * features. The ad comes last; Pro students see the thought for the day in its place.
 */
export default function HomeScreen() {
  const { isPro } = usePlan();
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const now = useMinute();
  const exams = useCurrentExam();
  const packSize = useSettings((s) => s.packSize);
  const dailyGoal = useSettings((s) => s.dailyGoal);
  const session = useSession((s) => s.current);
  const mock = useMock((s) => s.current);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const home = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/home") });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const primaryId = exams.papers.find((p) => p.isPrimary)?.id ?? exams.papers[0]?.id;

  // Keep questions on the phone for practice without a connection.
  useEffect(() => {
    if (primaryId) refreshPack(primaryId, packSize).catch(() => undefined);
  }, [primaryId, packSize]);

  const name = me.data?.isAnonymous ? null : me.data?.profile?.displayName?.split(" ")[0] || null;
  const daily = useDaily();
  const answered = daily.data?.answered ?? home.data?.today.answered ?? 0;
  const goal = daily.data?.goal ?? home.data?.today.goal ?? dailyGoal;
  const done = answered >= goal;
  const streak = home.data?.streak.current ?? 0;
  const greeting = t(greetingKey(new Date(now).getHours()));
  const dailyInk = done ? "#15803D" : "#C2410C";
  // Until the page is measured: the window without the status bar and the tab bar.
  const window = useWindowDimensions();
  const [height, setHeight] = useState(window.height - 104);
  const fit = fitFor(height);

  function say(text: string) {
    setNotice(text);
    setTimeout(() => setNotice(null), 3000);
  }

  async function practise() {
    if (starting) return;
    setStarting(true);
    try {
      const ok = await startDailyPractice(exams.ids.length ? exams.ids : null, t("dailyTitle"));
      if (!ok) say(t("practiceNone"));
    } catch (error) {
      say(error instanceof Offline ? t("offline") : t("somethingWrong"));
    } finally {
      setStarting(false);
    }
  }

  const tiles = [
    {
      key: "daily",
      art: "bullseye" as const,
      color: "orange" as const,
      title: t("featDaily"),
      onPress: () => router.push("/daily"),
    },
    {
      key: "mocks",
      art: "stopwatch" as const,
      color: "violet" as const,
      title: t("featMocks"),
      onPress: () => router.push("/mock-tests"),
    },
    {
      key: "pyq",
      art: "scroll" as const,
      color: "sky" as const,
      title: t("featPyq"),
      onPress: () => router.push("/pyq"),
    },
    {
      key: "study",
      art: "books" as const,
      color: "indigo" as const,
      title: t("featStudy"),
      onPress: () => router.push("/study"),
    },
    {
      key: "notes",
      art: "notebook" as const,
      color: "teal" as const,
      title: t("featNotes"),
      onPress: () => router.push("/(tabs)/notes"),
    },
    {
      key: "quizzes",
      art: "trophy" as const,
      color: "pink" as const,
      title: t("featQuizzes"),
      onPress: () => router.push("/quizzes"),
    },
  ];
  const rows = [0, 3].map((i) => tiles.slice(i, i + 3));

  const resume = mock
    ? {
        title: mock.titleEn,
        onPress: () => router.push("/mock"),
      }
    : session
      ? { title: session.title, onPress: () => router.push("/session") }
      : null;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.background }}>
      <Backdrop tone="violet" />
      <ScrollView
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: space[4],
          paddingVertical: fit.pad,
          gap: fit.gap,
        }}
        refreshControl={
          <RefreshControl
            refreshing={home.isRefetching}
            onRefresh={() => {
              void home.refetch();
              void daily.refetch();
              void exams.refetch();
            }}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
      >
        {/* Greeting with the exam under it, and the streak */}
        <Rise index={0}>
          <Row style={{ alignItems: "center", gap: space[3] }}>
            <PressableScale
              onPress={() => router.push("/(tabs)/me")}
              accessibilityRole="button"
              accessibilityLabel={t("tabMe")}
              scale={0.92}
            >
              <Avatar name={name ?? t("guestName")} size={48} />
            </PressableScale>
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="bold" numberOfLines={1}>
                {name ? `${greeting}, ${name}` : greeting}
              </Text>
              <ExamSwitcher compact />
            </View>
            <PressableScale
              onPress={() => router.push("/(tabs)/me")}
              accessibilityRole="button"
              accessibilityLabel={t("streakDays", { n: streak })}
              hitSlop={6}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                minHeight: 36,
                paddingHorizontal: space[3],
                borderRadius: radius.pill,
                backgroundColor: streak ? c.highlightSoft : c.surfaceMuted,
              }}
            >
              <Icon3D name="fire" size={18} style={{ opacity: streak ? 1 : 0.5 }} />
              <Text weight="bold" color={streak ? c.onHighlightSoft : c.textMuted}>
                {String(streak)}
              </Text>
            </PressableScale>
          </Row>
        </Rise>

        {/* Guests: "Save your progress" (or "Sign up to keep practising" once it's required) */}
        <SignupCard />

        {/* Daily practice: today's goal and one button */}
        <Rise index={1}>
          <View
            style={{
              padding: space[3],
              gap: space[2] + 2,
              borderRadius: radius.card,
              overflow: "hidden",
              boxShadow: shadow.md,
            }}
          >
            <Gradient colors={done ? ["#15803D", "#22C55E"] : ["#EA580C", "#F59E0B"]} />
            <Row style={{ gap: space[3], alignItems: "center" }}>
              <PressableScale
                onPress={() => router.push("/daily")}
                haptics="light"
                scale={0.98}
                accessibilityRole="button"
                accessibilityLabel={`${t("dailyTitle")}, ${t("dailyHomeBody", { n: answered, goal })}`}
                style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[3] }}
              >
                <Icon3D name={done ? "party" : "bullseye"} size={44} />
                <View style={{ flex: 1, gap: 1 }}>
                  <Text weight="bold" color="#FFFFFF" numberOfLines={1}>
                    {t("dailyTitle")}
                  </Text>
                  <Text variant="caption" weight="medium" color="#FFFFFF" numberOfLines={1}>
                    {done ? t("dailyDoneTitle") : t("dailyHomeShort", { n: answered, goal })}
                  </Text>
                </View>
              </PressableScale>
              <PressableScale
                onPress={() => (done ? router.push("/daily-review") : void practise())}
                disabled={starting}
                haptics="light"
                accessibilityRole="button"
                accessibilityLabel={
                  done
                    ? t("dailyRevise")
                    : answered
                      ? t("dailyContinue", { n: goal - answered })
                      : t("dailyStart")
                }
                hitSlop={4}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  minHeight: 42,
                  minWidth: 96,
                  paddingHorizontal: space[4],
                  borderRadius: radius.pill,
                  backgroundColor: "#FFFFFF",
                }}
              >
                {starting ? (
                  <ActivityIndicator color={dailyInk} />
                ) : (
                  <>
                    <Ionicons name={done ? "refresh" : "play"} size={16} color={dailyInk} />
                    <Text variant="label" weight="bold" color={dailyInk}>
                      {done ? t("dailyGoRevise") : answered ? t("dailyGoOn") : t("dailyGo")}
                    </Text>
                  </>
                )}
              </PressableScale>
            </Row>
            <ProgressBar
              value={answered / Math.max(1, goal)}
              color="#FFFFFF"
              trackColor="rgba(255,255,255,0.3)"
              height={6}
            />
          </View>
        </Rise>

        {notice ? (
          <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
            {notice}
          </Text>
        ) : null}

        {/* My progress, sharing its row with an open set or mock when there is one */}
        <Rise index={2}>
          <Row style={{ gap: space[2] + 2, alignItems: "stretch" }}>
            {resume ? (
              <LinkCard
                icon={<Ionicons name="play-circle" size={28} color={c.onAccentSoft} />}
                title={t("dailyGoOn")}
                sub={resume.title}
                label={`${t("homeResume")}: ${resume.title}`}
                tinted
                onPress={resume.onPress}
              />
            ) : null}
            <LinkCard
              icon={<Icon3D name="chart" size={30} />}
              title={t("progHomeTitle")}
              sub={resume ? undefined : t("progHomeSub")}
              badge={isPro ? null : <ProBadge small />}
              chevron={!resume}
              onPress={() => router.push("/progress")}
            />
          </Row>
        </Rise>

        {/* Every feature. The tiles take up spare height on tall phones. */}
        <View style={{ gap: space[2], flexGrow: 1, maxHeight: fit.grid }}>
          {fit.tight ? null : (
            <Rise index={3}>
              <Text weight="bold">{t("homeEverything")}</Text>
            </Rise>
          )}
          {rows.map((row, i) => (
            <Rise
              key={row[0]!.key}
              index={3 + i}
              style={{ flexGrow: 1, flexShrink: 0, flexBasis: fit.tile, minHeight: fit.tile }}
            >
              <Row style={{ gap: space[2] + 2, alignItems: "stretch", flexGrow: 1 }}>
                {row.map(({ key, ...tile }) => (
                  <FeatureShortcut key={key} {...tile} iconSize={fit.icon} />
                ))}
              </Row>
            </Rise>
          ))}
        </View>

        {/* Last: the ad; for Pro (or when no ad is available) the thought for the day */}
        <Rise index={5} style={{ flexGrow: 1, justifyContent: "flex-end" }}>
          <AdBanner
            placement="HOME_BANNER"
            fallback={<ThoughtCard text={t(quoteOfDay(now))} tight={fit.tight} />}
          />
        </Rise>
      </ScrollView>
    </SafeAreaView>
  );
}

/** A slim card that opens a page: an icon, a title and a line under it. */
function LinkCard({
  icon,
  title,
  sub,
  label,
  badge,
  tinted,
  chevron,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  sub?: string;
  label?: string;
  badge?: ReactNode;
  tinted?: boolean;
  chevron?: boolean;
  onPress: () => void;
}) {
  const { c, space, radius, shadow } = useTheme();
  const ink = tinted ? c.onAccentSoft : c.text;
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: space[2] + 2,
        minHeight: 56,
        paddingHorizontal: space[3],
        paddingVertical: space[2],
        borderRadius: radius.lg,
        backgroundColor: tinted ? c.accentSoft : c.surface,
        borderWidth: 1,
        borderColor: tinted ? c.accentSoft : c.border,
        boxShadow: tinted ? undefined : shadow.sm,
      }}
    >
      {icon}
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" weight="bold" color={ink} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text variant="caption" color={tinted ? ink : c.textMuted} numberOfLines={1}>
            {sub}
          </Text>
        ) : badge ? (
          <View style={{ alignSelf: "flex-start" }}>{badge}</View>
        ) : null}
      </View>
      {sub ? badge : null}
      {chevron ? <Ionicons name="chevron-forward" size={18} color={c.textMuted} /> : null}
    </PressableScale>
  );
}

/** The thought for the day, where Basic students see the ad. Grows a little on tall phones. */
function ThoughtCard({ text, tight }: { text: string; tight: boolean }) {
  const { space } = useTheme();
  const { t } = useT();
  const art = tight ? 48 : 76;
  return (
    <HeroCard
      style={{
        flexGrow: 1,
        maxHeight: 136,
        justifyContent: "center",
        paddingVertical: space[2] + 2,
        paddingHorizontal: space[4],
      }}
    >
      <Row style={{ gap: space[3] }}>
        <View style={{ flex: 1, gap: 2 }}>
          {tight ? null : (
            <Text variant="caption" weight="semibold" style={{ opacity: 0.85 }}>
              {t("homeQuoteLabel")}
            </Text>
          )}
          <Text variant="label" weight="bold" numberOfLines={3}>
            {`“${text}”`}
          </Text>
        </View>
        <Image
          source={welcomePng}
          accessible={false}
          accessibilityIgnoresInvertColors
          resizeMode="contain"
          style={{ width: art, height: art }}
        />
      </Row>
    </HeroCard>
  );
}
