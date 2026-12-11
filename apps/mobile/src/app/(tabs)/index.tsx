import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, RefreshControl, ScrollView, View } from "react-native";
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
 * Home: a greeting and the exam, a thought for the day with today's goal, one big button for
 * today's practice, and every feature as a large tile. Plain on purpose: everything the app
 * does is one tap from here.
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
  const several = exams.papers.length > 1;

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
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[12] }}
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
        {/* Greeting, exam and streak */}
        <Rise index={0}>
          <Row style={{ alignItems: "center", gap: space[3] }}>
            <PressableScale
              onPress={() => router.push("/(tabs)/me")}
              accessibilityRole="button"
              accessibilityLabel={t("tabMe")}
              scale={0.92}
            >
              <Avatar name={name ?? t("guestName")} size={46} />
            </PressableScale>
            {/* With a name: "Good afternoon" over "Hi, Asha". Without one, just the greeting. */}
            <View style={{ flex: 1, gap: 2 }}>
              {name ? (
                <Text variant="caption" color={c.textMuted}>
                  {t(greetingKey(new Date(now).getHours()))}
                </Text>
              ) : null}
              <Text variant="heading" weight="bold" numberOfLines={1}>
                {name ? t("homeHello", { name }) : t(greetingKey(new Date(now).getHours()))}
              </Text>
            </View>
            <PressableScale
              onPress={() => router.push("/(tabs)/me")}
              accessibilityRole="button"
              accessibilityLabel={t("streakDays", { n: streak })}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                minHeight: 40,
                paddingHorizontal: space[3],
                borderRadius: radius.pill,
                backgroundColor: streak ? c.highlightSoft : c.surfaceMuted,
              }}
            >
              <Icon3D name="fire" size={20} style={{ opacity: streak ? 1 : 0.5 }} />
              <Text weight="bold" color={streak ? c.onHighlightSoft : c.textMuted}>
                {String(streak)}
              </Text>
            </PressableScale>
          </Row>
        </Rise>

        <Rise index={1}>
          <ExamSwitcher />
        </Rise>

        {/* Guests: "Save your progress" (or "Sign up to keep practising" once it's required) */}
        <Rise index={2}>
          <SignupCard />
        </Rise>

        {/* Thought for the day, with today's goal */}
        <Rise index={2}>
          <HeroCard style={{ gap: space[3], paddingRight: space[3] }}>
            <Row style={{ alignItems: "flex-start", gap: space[2] }}>
              <View style={{ flex: 1, gap: space[2], paddingTop: space[1] }}>
                <Text
                  variant="caption"
                  weight="semibold"
                  style={{ opacity: 0.85, letterSpacing: 0.5 }}
                >
                  {t("homeQuoteLabel").toUpperCase()}
                </Text>
                <Text variant="heading" weight="bold">
                  {`“${t(quoteOfDay(now))}”`}
                </Text>
              </View>
              <Image
                source={welcomePng}
                accessible={false}
                accessibilityIgnoresInvertColors
                resizeMode="contain"
                style={{ width: 104, height: 104 }}
              />
            </Row>
          </HeroCard>
        </Rise>

        {/* Continue an open set or mock */}
        {resume ? (
          <Rise index={3}>
            <PressableScale
              onPress={resume.onPress}
              haptics="light"
              accessibilityRole="button"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space[3],
                padding: space[3],
                borderRadius: radius.lg,
                backgroundColor: c.accentSoft,
              }}
            >
              <Ionicons name="play-circle" size={30} color={c.onAccentSoft} />
              <View style={{ flex: 1 }}>
                <Text variant="caption" color={c.onAccentSoft}>
                  {t("homeResume")}
                </Text>
                <Text weight="bold" color={c.onAccentSoft} numberOfLines={1}>
                  {resume.title}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={c.onAccentSoft} />
            </PressableScale>
          </Rise>
        ) : null}

        {/* Daily practice: today's goal, and the one big button */}
        <Rise index={4}>
          <View
            style={{
              padding: space[4],
              gap: space[3],
              borderRadius: radius.card,
              overflow: "hidden",
              boxShadow: shadow.md,
            }}
          >
            <Gradient colors={done ? ["#15803D", "#22C55E"] : ["#EA580C", "#F59E0B"]} />
            <PressableScale
              onPress={() => router.push("/daily")}
              haptics="light"
              scale={0.98}
              accessibilityRole="button"
              accessibilityLabel={t("dailyTitle")}
              style={{ gap: space[3] }}
            >
              <Row style={{ gap: space[3], alignItems: "center" }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text
                    variant="caption"
                    weight="semibold"
                    color="#FFFFFF"
                    style={{ opacity: 0.9, letterSpacing: 0.5 }}
                  >
                    {t("dailyTitle").toUpperCase()}
                  </Text>
                  <Text variant="heading" weight="bold" color="#FFFFFF">
                    {done ? t("dailyDoneTitle") : t("dailyHomeBody", { n: answered, goal })}
                  </Text>
                  <Text
                    variant="caption"
                    color="#FFFFFF"
                    style={{ opacity: 0.92 }}
                    numberOfLines={1}
                  >
                    {several || !exams.current
                      ? t("dailyFromAll")
                      : t("dailyFromOne", { exam: exams.current.label })}
                  </Text>
                </View>
                <Icon3D name={done ? "party" : "bullseye"} size={64} />
              </Row>
              <ProgressBar
                value={answered / Math.max(1, goal)}
                color="#FFFFFF"
                trackColor="rgba(255,255,255,0.3)"
              />
            </PressableScale>
            <PressableScale
              onPress={() => (done ? router.push("/daily-review") : void practise())}
              disabled={starting}
              haptics="light"
              accessibilityRole="button"
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: space[2],
                minHeight: 48,
                borderRadius: radius.pill,
                backgroundColor: "#FFFFFF",
              }}
            >
              {starting ? (
                <ActivityIndicator color="#EA580C" />
              ) : (
                <Ionicons
                  name={done ? "refresh" : "play"}
                  size={18}
                  color={done ? "#15803D" : "#EA580C"}
                />
              )}
              <Text weight="bold" color={done ? "#15803D" : "#EA580C"}>
                {done
                  ? t("dailyRevise")
                  : answered
                    ? t("dailyContinue", { n: goal - answered })
                    : t("dailyStart")}
              </Text>
            </PressableScale>
          </View>
        </Rise>

        {notice ? (
          <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
            {notice}
          </Text>
        ) : null}

        {/* Progress: readiness, syllabus and accuracy for the exam */}
        <Rise index={5}>
          <PressableScale
            onPress={() => router.push("/progress")}
            haptics="light"
            accessibilityRole="button"
            accessibilityLabel={t("progHomeTitle")}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space[3],
              padding: space[3],
              borderRadius: radius.card,
              backgroundColor: c.surface,
              borderWidth: 1,
              borderColor: c.border,
              boxShadow: shadow.sm,
            }}
          >
            <Icon3D name="chart" size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="bold">{t("progHomeTitle")}</Text>
              <Text variant="caption" color={c.textMuted}>
                {t("progHomeSub")}
              </Text>
            </View>
            {isPro ? null : <ProBadge />}
            <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
          </PressableScale>
        </Rise>

        <AdBanner placement="HOME_BANNER" />

        {/* Every feature */}
        <Rise index={6}>
          <Text variant="heading" weight="bold">
            {t("homeEverything")}
          </Text>
        </Rise>
        <Rise index={7}>
          <View style={{ gap: space[3] }}>
            {rows.map((row) => (
              <Row key={row[0]!.key} style={{ gap: space[3], alignItems: "stretch" }}>
                {row.map(({ key, ...tile }) => (
                  <FeatureShortcut key={key} {...tile} />
                ))}
              </Row>
            ))}
          </View>
        </Rise>
      </ScrollView>
    </SafeAreaView>
  );
}
