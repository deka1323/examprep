import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { Rise, Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import {
  Button,
  Card,
  Chip,
  HeroCard,
  Loading,
  Message,
  PressableScale,
  ProgressBar,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { usePlan } from "@/lib/pro.ts";
import { km, useFormatValue } from "@/lib/fitness.ts";
import { startRevision, startStudy } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { FitnessKind, PetStandardView } from "@/lib/types.ts";
import { clock } from "@examprep/shared/track";

// ---- What the API sends ----------------------------------------------------------------------

type Status = "NOT_STARTED" | "PRACTISING" | "WEAK" | "COMPLETED";
type Direction = "UP" | "DOWN" | "FLAT";
type Named = { nameEn: string; nameAs: string | null };

interface TopicRef extends Named {
  topicId: string;
  subjectId: string;
  subjectEn: string;
  subjectAs: string | null;
}

interface StudyProgress {
  paper: { id: string } & Named;
  exam: { date: string; tentative: boolean; daysLeft: number } | null;
  days: number;
  readiness: {
    score: number | null;
    label: "NOT_STARTED" | "BUILDING" | "GETTING_THERE" | "READY";
    needed: number;
    parts: { coverage: number; accuracy: number; mocks: number | null; consistency: number };
    likely: { low: number; high: number; max: number } | null;
  };
  period: {
    answered: number;
    prevAnswered: number;
    answeredChange: number | null;
    perDay: number;
    correct: number;
    wrong: number;
    skipped: number;
    accuracy: number | null;
    prevAccuracy: number | null;
    avgTimeMs: number | null;
    activeDays: number;
    goal: number;
    goalDays: number;
    trend: { earlier: number; later: number; direction: Direction };
    series: Array<{
      date: string;
      answered: number;
      correct: number;
      wrong: number;
      skipped: number;
    }>;
  };
  streak: { current: number; longest: number };
  coverage: {
    topics: number;
    completed: number;
    practising: number;
    weak: number;
    notStarted: number;
    coveredPct: number;
    startedPct: number;
    subjects: Array<
      {
        id: string;
        total: number;
        completed: number;
        attempted: number;
        accuracy: number | null;
      } & Named & {
          coveredPct: number;
          topics: Array<
            { id: string; attempted: number; accuracy: number | null; status: Status } & Named
          >;
        }
    >;
  };
  difficulty: Array<{
    difficulty: string;
    answered: number;
    correct: number;
    accuracy: number | null;
  }>;
  speed: { avgTimeMs: number | null; targetTimeMs: number | null };
  guesses: { guessed: number; guessedRight: number; netMarks: number };
  changed: { changed: number; endedWrong: number };
  negative: { perWrong: number; wrong: number; marksLost: number } | null;
  revision: { due: number; mistakes: number };
  fading: Array<TopicRef & { daysSince: number }>;
  focus: Array<
    TopicRef & {
      reason: "WEAK" | "SLOW" | "FADING" | "NOT_STARTED";
      accuracy?: number | null;
      avgTimeMs?: number | null;
      daysSince?: number | null;
    }
  >;
}

interface TestsProgress {
  results: Array<{
    testId: string;
    titleEn: string;
    titleAs: string | null;
    date: string;
    score: number;
    maxScore: number;
    scorePct: number | null;
    percentile: number;
    rank: number | null;
    districtRank: number | null;
    accuracy: number | null;
  }>;
  summary: {
    taken: number;
    bestPct: number;
    averagePct: number;
    latestPercentile: number;
    trend: Direction | null;
  } | null;
}

interface FitnessProgress {
  days: number;
  pet: {
    paperId: string;
    standards: PetStandardView[];
    genderNeeded: boolean;
    readiness: number | null;
  } | null;
  period: {
    activeDays: number;
    prevActiveDays: number;
    workouts: number;
    distanceM: Record<string, number>;
    prevDistanceM: Record<string, number>;
    series: Array<{ date: string; distanceM: number; logs: number }>;
  };
  runTrend: Array<{
    distanceM: number;
    weeks: Array<{ week: string; bestSeconds: number | null }>;
  }>;
  logTrend: Array<{ kind: FitnessKind; weeks: Array<{ week: string; best: number | null }> }>;
}

// ---- Small building blocks ------------------------------------------------------------------

type Tab = "study" | "tests" | "fitness";
const PERIODS = ["7", "30", "45", "60"] as const;
type Period = (typeof PERIODS)[number];

function Ring({ value, size = 92, label }: { value: number; size?: number; label: string }) {
  const r = size / 2 - 7;
  const circumference = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="rgba(255,255,255,0.25)"
          strokeWidth={9}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="#FFFFFF"
          strokeWidth={9}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference * Math.min(1, value / 100)} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text weight="bold" style={{ fontSize: 26 }}>
        {String(value)}
      </Text>
      <Text variant="caption" style={{ opacity: 0.85, marginTop: -4 }}>
        {label}
      </Text>
    </View>
  );
}

function SectionTitle({ children, hint }: { children: string; hint?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 2, marginTop: 4 }}>
      <Text variant="heading" weight="bold">
        {children}
      </Text>
      {hint ? (
        <Text variant="caption" color={c.textMuted}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** A number with a label and, under it, how it compares with the period before. */
function Metric({
  value,
  label,
  delta,
  note,
}: {
  value: string;
  label: string;
  /** Positive is better, negative worse; null shows no arrow. */
  delta?: number | null;
  note?: string;
}) {
  const { c, space } = useTheme();
  const up = (delta ?? 0) > 0;
  const color =
    delta === null || delta === undefined || delta === 0 ? c.textMuted : up ? c.correct : c.wrong;
  return (
    <Card style={{ flex: 1, padding: space[3], gap: 2 }}>
      <Text variant="caption" color={c.textMuted}>
        {label}
      </Text>
      <Text variant="title" weight="bold" style={{ fontVariant: ["tabular-nums"] }}>
        {value}
      </Text>
      {note ? (
        <Row style={{ gap: 2 }}>
          {delta ? (
            <Ionicons name={up ? "arrow-up" : "arrow-down"} size={12} color={color} />
          ) : null}
          <Text variant="caption" color={color} numberOfLines={2} style={{ flexShrink: 1 }}>
            {note}
          </Text>
        </Row>
      ) : null}
    </Card>
  );
}

/** Bars for each day, stacked from parts (right, wrong, skipped…), oldest on the left. */
function DayBars({
  days,
  parts,
  height = 120,
}: {
  days: Array<{ date: string; values: number[] }>;
  parts: Array<{ color: string; label: string }>;
  height?: number;
}) {
  const { c, space } = useTheme();
  const { lang } = useT();
  const max = Math.max(1, ...days.map((d) => d.values.reduce((a, b) => a + b, 0)));
  const gap = days.length > 31 ? 1 : 3;
  const dayLabel = (date: string) =>
    new Date(`${date}T00:00:00+05:30`).toLocaleDateString(lang === "as" ? "as-IN" : "en-IN", {
      day: "numeric",
      month: "short",
      timeZone: "Asia/Kolkata",
    });
  return (
    <View style={{ gap: space[2] }}>
      <View style={{ height, flexDirection: "row", alignItems: "flex-end", gap }}>
        {days.map((d) => {
          const total = d.values.reduce((a, b) => a + b, 0);
          return (
            <View
              key={d.date}
              style={{
                flex: 1,
                height: total ? Math.max(3, (total / max) * height) : 3,
                borderRadius: 3,
                overflow: "hidden",
                backgroundColor: total ? undefined : c.surfaceMuted,
                flexDirection: "column-reverse",
              }}
            >
              {total
                ? d.values.map((v, i) =>
                    v ? (
                      <View key={i} style={{ flex: v, backgroundColor: parts[i]!.color }} />
                    ) : null,
                  )
                : null}
            </View>
          );
        })}
      </View>
      <Row style={{ justifyContent: "space-between" }}>
        <Text variant="caption" color={c.textMuted}>
          {dayLabel(days[0]!.date)}
        </Text>
        <Text variant="caption" color={c.textMuted}>
          {dayLabel(days.at(-1)!.date)}
        </Text>
      </Row>
      {parts.length > 1 ? (
        <Row style={{ gap: space[3], flexWrap: "wrap" }}>
          {parts.map((p) => (
            <Row key={p.label} style={{ gap: 4 }}>
              <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: p.color }} />
              <Text variant="caption" color={c.textMuted}>
                {p.label}
              </Text>
            </Row>
          ))}
        </Row>
      ) : null}
    </View>
  );
}
const t2 = (n: number) => String(Math.round(n * 10) / 10);
/** Marks keep two decimals: negative marking is often 0.25 or 0.33. */
const marks = (n: number) => String(Math.round(n * 100) / 100);

function ErrorBox({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useT();
  return (
    <Message
      icon={error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
      title={error instanceof Offline ? t("offline") : t("somethingWrong")}
      action={t("retry")}
      onAction={retry}
    />
  );
}

/** "+18%" / "−5%" from a share. */
const signed = (share: number) =>
  `${share > 0 ? "+" : share < 0 ? "−" : ""}${Math.abs(Math.round(share * 100))}%`;

// ---- The screen -------------------------------------------------------------------------------

/**
 * How the preparation is going, for the exam chosen at the top: study (readiness, questions a
 * day, accuracy, the syllabus, how the student answers, what to focus on), mock tests, and
 * fitness for the physical test, over the last 7, 30, 45 or 60 days.
 */
export default function ProgressScreen() {
  const { t } = useT();
  const { space } = useTheme();
  const exams = useCurrentExam();
  const [tab, setTab] = useState<Tab>("study");
  const [period, setPeriod] = useState<Period>("30");
  // Readiness and the syllabus are per exam: the chosen one, else the main one.
  const paperId = exams.single?.id;
  const { limits } = usePlan();

  // Basic: what the analysis shows, and the way to Pro (no requests that would only say no).
  if (limits && !limits.progress)
    return (
      <Screen backdrop="violet">
        <PageHeader title={t("progTitle")} subtitle={t("progSubtitle")} />
        <Message
          icon="analytics-outline"
          title={t("proProgressTitle")}
          body={t("progLockedBody")}
          action={t("proSee")}
          onAction={() => router.push({ pathname: "/plans", params: { reason: "PROGRESS" } })}
        />
      </Screen>
    );

  return (
    <Screen backdrop="violet">
      <PageHeader title={t("progTitle")} subtitle={t("progSubtitle")} />
      <Rise index={0}>
        <ExamSwitcher allowAll={false} />
      </Rise>
      <Rise index={1}>
        <Segmented
          options={[
            { value: "study", label: t("progTabStudy") },
            { value: "tests", label: t("progTabTests") },
            { value: "fitness", label: t("progTabFitness") },
          ]}
          value={tab}
          onChange={setTab}
        />
      </Rise>
      {tab !== "tests" ? (
        <Rise index={2}>
          <Row style={{ gap: space[2] }}>
            {PERIODS.map((p) => (
              <Chip
                key={p}
                label={t("progDays", { n: p })}
                selected={period === p}
                onPress={() => setPeriod(p)}
              />
            ))}
          </Row>
        </Rise>
      ) : null}
      {exams.loading ? <Loading /> : null}
      {!exams.loading && !paperId ? (
        <Message
          title={t("myExams")}
          action={t("myExams")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {paperId && tab === "study" ? <StudyTab paperId={paperId} days={period} /> : null}
      {paperId && tab === "tests" ? <TestsTab paperId={paperId} /> : null}
      {paperId && tab === "fitness" ? <FitnessTab paperId={paperId} days={period} /> : null}
      <View style={{ height: space[6] }} />
    </Screen>
  );
}

// ---- Study ------------------------------------------------------------------------------------

function StudyTab({ paperId, days }: { paperId: string; days: Period }) {
  const { t, pick } = useT();
  const { c, space, radius } = useTheme();
  const progress = useQuery({
    queryKey: ["progress", paperId, days],
    queryFn: () => api<StudyProgress>(`/progress?paperId=${paperId}&days=${days}`),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (progress.isPending) return <Loading />;
  if (progress.isError) return <ErrorBox error={progress.error} retry={() => progress.refetch()} />;
  const p = progress.data;
  const r = p.readiness;
  const n = Number(days);

  async function practise(item: TopicRef, revise: boolean) {
    if (revise) {
      router.push({
        pathname: "/revise",
        params: { papers: paperId, topicId: item.topicId, title: pick(item) },
      });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const ok = await startStudy({
        paperIds: [paperId],
        subjectId: item.subjectId,
        topicId: item.topicId,
        title: pick(item),
      });
      if (!ok)
        router.push({
          pathname: "/revise",
          params: { papers: paperId, topicId: item.topicId, title: pick(item) },
        });
    } finally {
      setBusy(false);
    }
  }

  const statusColor: Record<Status, string> = {
    COMPLETED: c.correct,
    PRACTISING: c.accent,
    WEAK: c.wrong,
    NOT_STARTED: c.surfaceMuted,
  };
  const focusIcon = {
    WEAK: "alert-circle",
    SLOW: "time",
    FADING: "hourglass",
    NOT_STARTED: "flag",
  } as const;
  const answeredDelta = p.period.answeredChange;
  const accDelta =
    p.period.accuracy !== null && p.period.prevAccuracy !== null
      ? p.period.accuracy - p.period.prevAccuracy
      : null;
  const diffOrder = ["EASY", "MEDIUM", "HARD"];

  return (
    <>
      {/* Readiness */}
      <Rise index={3}>
        <HeroCard style={{ gap: space[3] }}>
          <Row style={{ gap: space[4], alignItems: "center" }}>
            {r.score !== null ? <Ring value={r.score} label="/100" /> : null}
            <View style={{ flex: 1, gap: 4 }}>
              <Text
                variant="caption"
                weight="semibold"
                style={{ opacity: 0.85, letterSpacing: 0.5 }}
              >
                {t("progReadiness").toUpperCase()}
              </Text>
              <Text variant="heading" weight="bold">
                {t(`progReady${r.label}` as Key)}
              </Text>
              {r.score === null ? (
                <Text variant="caption" style={{ opacity: 0.9 }}>
                  {r.label === "NOT_STARTED"
                    ? t("progReadyFirst")
                    : t("progReadyNeed", { n: r.needed })}
                </Text>
              ) : null}
              {r.likely ? (
                <Text variant="caption" weight="semibold">
                  {t("progLikely", r.likely)}
                </Text>
              ) : null}
              {p.exam ? (
                <Row style={{ gap: 4 }}>
                  <Ionicons name="calendar" size={13} color="#FFFFFF" />
                  <Text variant="caption" weight="semibold">
                    {t(p.exam.tentative ? "progExamInTentative" : "progExamIn", {
                      n: p.exam.daysLeft,
                    })}
                  </Text>
                </Row>
              ) : null}
            </View>
          </Row>
          {r.label !== "NOT_STARTED" ? (
            <View style={{ gap: space[2] }}>
              {(
                [
                  ["progPartCoverage", r.parts.coverage],
                  ["progPartAccuracy", r.parts.accuracy],
                  ["progPartMocks", r.parts.mocks],
                  ["progPartConsistency", r.parts.consistency],
                ] as const
              ).map(([key, value]) => (
                <Row key={key} style={{ gap: space[2] }}>
                  <Text variant="caption" style={{ width: 118, opacity: 0.9 }} numberOfLines={1}>
                    {t(key)}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <ProgressBar
                      value={(value ?? 0) / 100}
                      color="#FFFFFF"
                      trackColor="rgba(255,255,255,0.25)"
                      height={6}
                    />
                  </View>
                  <Text variant="caption" weight="bold" style={{ width: 34, textAlign: "right" }}>
                    {value === null ? "–" : String(value)}
                  </Text>
                </Row>
              ))}
              <Text variant="caption" style={{ opacity: 0.8 }}>
                {t("progHowScore")}
              </Text>
            </View>
          ) : null}
        </HeroCard>
      </Rise>

      {/* This period at a glance */}
      <Rise index={4}>
        <View style={{ gap: space[3] }}>
          <Row style={{ alignItems: "stretch", gap: space[3] }}>
            <Metric
              label={t("progQuestions")}
              value={String(p.period.answered)}
              delta={answeredDelta}
              note={
                answeredDelta !== null
                  ? t("progVsBefore", { v: signed(answeredDelta), n })
                  : t("progNoBefore", { n })
              }
            />
            <Metric
              label={t("accuracy")}
              value={p.period.accuracy === null ? "–" : `${Math.round(p.period.accuracy)}%`}
              delta={accDelta}
              note={
                accDelta !== null
                  ? t("progVsBefore", {
                      v: `${accDelta >= 0 ? "+" : "−"}${Math.abs(Math.round(accDelta))}`,
                      n,
                    })
                  : undefined
              }
            />
          </Row>
          <Row style={{ alignItems: "stretch", gap: space[3] }}>
            <Metric label={t("progPerDay")} value={t2(p.period.perDay)} />
            <Metric label={t("progActiveDays")} value={`${p.period.activeDays}/${n}`} />
            <Metric label={t("progStreak")} value={String(p.streak.current)} />
          </Row>
        </View>
      </Rise>

      {/* Questions each day */}
      <Rise index={5}>
        <Card style={{ gap: space[3] }}>
          <SectionTitle
            hint={t("progTrendDetail", { a: p.period.trend.earlier, b: p.period.trend.later })}
          >
            {t("progDailyTitle")}
          </SectionTitle>
          <DayBars
            days={p.period.series.map((d) => ({
              date: d.date,
              values: [d.correct, d.wrong, d.skipped],
            }))}
            parts={[
              { color: c.correct, label: t("progRight") },
              { color: c.wrong, label: t("progWrong") },
              { color: c.border, label: t("progSkipped") },
            ]}
          />
          <Row style={{ gap: space[2], alignItems: "flex-start" }}>
            <Ionicons
              name={
                p.period.trend.direction === "UP"
                  ? "trending-up"
                  : p.period.trend.direction === "DOWN"
                    ? "trending-down"
                    : "remove"
              }
              size={20}
              color={
                p.period.trend.direction === "UP"
                  ? c.correct
                  : p.period.trend.direction === "DOWN"
                    ? c.wrong
                    : c.textMuted
              }
            />
            <View style={{ flex: 1 }}>
              <Text weight="semibold">{t(`progTrend${p.period.trend.direction}` as Key)}</Text>
              <Text variant="caption" color={c.textMuted}>
                {t("progGoalDays", { n: p.period.goalDays, days: n })}
              </Text>
            </View>
          </Row>
        </Card>
      </Rise>

      {/* Focus next */}
      <Rise index={6}>
        <SectionTitle>{t("progFocusTitle")}</SectionTitle>
      </Rise>
      <Rise index={7}>
        <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
          {p.focus.length === 0 ? (
            <Text color={c.textMuted} style={{ padding: space[4] }}>
              {t("progFocusNone")}
            </Text>
          ) : (
            p.focus.map((f, i) => {
              const tone =
                f.reason === "WEAK" ? c.wrong : f.reason === "NOT_STARTED" ? c.accent : c.caution;
              const why =
                f.reason === "WEAK"
                  ? t("progFocusWEAK", { n: Math.round(f.accuracy ?? 0) })
                  : f.reason === "SLOW"
                    ? t("progFocusSLOW", { s: Math.round((f.avgTimeMs ?? 0) / 1000) })
                    : f.reason === "FADING"
                      ? t("progFocusFADING", { n: f.daysSince ?? 0 })
                      : t("progFocusNOT_STARTED");
              return (
                <PressableScale
                  key={f.topicId}
                  onPress={() => practise(f, f.reason === "WEAK" || f.reason === "FADING")}
                  haptics="light"
                  scale={0.99}
                  accessibilityRole="button"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space[3],
                    padding: space[3],
                    paddingHorizontal: space[4],
                    borderBottomWidth: i === p.focus.length - 1 ? 0 : 1,
                    borderBottomColor: c.surfaceMuted,
                  }}
                  pressedStyle={{ backgroundColor: c.surfaceMuted }}
                >
                  <Ionicons name={focusIcon[f.reason]} size={22} color={tone} />
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text weight="semibold" numberOfLines={1}>
                      {pick(f)}
                    </Text>
                    <Text variant="caption" color={c.textMuted} numberOfLines={1}>
                      {`${pick({ nameEn: f.subjectEn, nameAs: f.subjectAs })} · `}
                      <Text variant="caption" weight="semibold" color={tone}>
                        {why}
                      </Text>
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
                </PressableScale>
              );
            })
          )}
        </Card>
      </Rise>

      {/* Syllabus */}
      <Rise index={8}>
        <SectionTitle hint={t("progSyllabusRule")}>{t("progSyllabusTitle")}</SectionTitle>
      </Rise>
      <Rise index={9}>
        {p.coverage.topics === 0 ? (
          <Card>
            <Text color={c.textMuted}>{t("progNoSyllabus")}</Text>
          </Card>
        ) : (
          <Card style={{ gap: space[3] }}>
            <Row style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
              <Text variant="heading" weight="bold" style={{ flex: 1 }}>
                {t("progSyllabusDone", { n: p.coverage.coveredPct })}
              </Text>
              <Text variant="caption" color={c.textMuted}>
                {t("progSyllabusStarted", { n: p.coverage.startedPct })}
              </Text>
            </Row>
            {/* One bar split by topic status */}
            <View
              style={{
                height: 14,
                flexDirection: "row",
                borderRadius: radius.pill,
                overflow: "hidden",
                backgroundColor: c.surfaceMuted,
              }}
            >
              {(["COMPLETED", "PRACTISING", "WEAK", "NOT_STARTED"] as const).map((s) => {
                const count =
                  s === "COMPLETED"
                    ? p.coverage.completed
                    : s === "PRACTISING"
                      ? p.coverage.practising
                      : s === "WEAK"
                        ? p.coverage.weak
                        : p.coverage.notStarted;
                return count ? (
                  <View key={s} style={{ flex: count, backgroundColor: statusColor[s] }} />
                ) : null;
              })}
            </View>
            <Row style={{ flexWrap: "wrap", gap: space[3] }}>
              {(
                [
                  ["COMPLETED", p.coverage.completed],
                  ["PRACTISING", p.coverage.practising],
                  ["WEAK", p.coverage.weak],
                  ["NOT_STARTED", p.coverage.notStarted],
                ] as const
              ).map(([s, count]) => (
                <Row key={s} style={{ gap: 4 }}>
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      backgroundColor: s === "NOT_STARTED" ? c.border : statusColor[s],
                    }}
                  />
                  <Text variant="caption" color={c.textMuted}>
                    {`${t(`progStatus${s}` as Key)} ${count}`}
                  </Text>
                </Row>
              ))}
            </Row>
          </Card>
        )}
      </Rise>
      {p.coverage.subjects.map((s, i) => {
        const expanded = open === s.id;
        return (
          <Rise key={s.id} index={10 + i}>
            <Card style={{ gap: space[2] }}>
              <PressableScale
                onPress={() => setOpen(expanded ? null : s.id)}
                scale={0.99}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                style={{ gap: space[2] }}
              >
                <Row style={{ gap: space[2] }}>
                  <Text weight="bold" style={{ flex: 1 }} numberOfLines={1}>
                    {pick(s)}
                  </Text>
                  <Text weight="bold" color={c.textMuted}>{`${s.coveredPct}%`}</Text>
                  <Ionicons
                    name={expanded ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={c.textMuted}
                  />
                </Row>
                <ProgressBar value={s.coveredPct / 100} color={c.correct} />
                <Text variant="caption" color={c.textMuted}>
                  {t("progTopicsDone", { done: s.completed, total: s.total })}
                  {s.accuracy !== null
                    ? ` · ${t("progTopicLine", { n: s.attempted, acc: Math.round(s.accuracy) })}`
                    : ""}
                </Text>
              </PressableScale>
              {expanded
                ? s.topics.map((topic) => (
                    <PressableScale
                      key={topic.id}
                      onPress={() =>
                        practise(
                          {
                            ...topic,
                            topicId: topic.id,
                            subjectId: s.id,
                            subjectEn: s.nameEn,
                            subjectAs: s.nameAs,
                          },
                          topic.status === "COMPLETED" || topic.status === "WEAK",
                        )
                      }
                      scale={0.99}
                      accessibilityRole="button"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: space[3],
                        paddingVertical: space[2],
                        borderTopWidth: 1,
                        borderTopColor: c.surfaceMuted,
                      }}
                    >
                      <View
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 5,
                          backgroundColor:
                            topic.status === "NOT_STARTED" ? c.border : statusColor[topic.status],
                        }}
                      />
                      <View style={{ flex: 1, gap: 1 }}>
                        <Text weight="medium" numberOfLines={1}>
                          {pick(topic)}
                        </Text>
                        <Text variant="caption" color={c.textMuted}>
                          {topic.attempted
                            ? t("progTopicLine", {
                                n: topic.attempted,
                                acc: Math.round(topic.accuracy ?? 0),
                              })
                            : t("progTopicNone")}
                        </Text>
                      </View>
                      <Text
                        variant="caption"
                        weight="semibold"
                        color={topic.status === "WEAK" ? c.wrong : c.textMuted}
                      >
                        {t(`progStatus${topic.status}` as Key)}
                      </Text>
                    </PressableScale>
                  ))
                : null}
            </Card>
          </Rise>
        );
      })}

      {/* How you answer */}
      <SectionTitle>{t("progHowTitle")}</SectionTitle>
      {p.period.answered === 0 ? (
        <Card>
          <Text color={c.textMuted}>{t("progNoAnswers")}</Text>
        </Card>
      ) : (
        <Card style={{ gap: space[4] }}>
          <View style={{ gap: space[2] }}>
            <Text weight="semibold">{t("progByDifficulty")}</Text>
            {[...p.difficulty]
              .sort((a, b) => diffOrder.indexOf(a.difficulty) - diffOrder.indexOf(b.difficulty))
              .map((d) => (
                <Row key={d.difficulty} style={{ gap: space[2] }}>
                  <Text variant="caption" style={{ width: 72 }}>
                    {t(`level${d.difficulty}` as Key)}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <ProgressBar
                      value={(d.accuracy ?? 0) / 100}
                      color={
                        (d.accuracy ?? 0) >= 60
                          ? c.correct
                          : (d.accuracy ?? 0) >= 40
                            ? c.caution
                            : c.wrong
                      }
                    />
                  </View>
                  <Text variant="caption" weight="bold" style={{ width: 78, textAlign: "right" }}>
                    {`${Math.round(d.accuracy ?? 0)}% · ${d.answered}`}
                  </Text>
                </Row>
              ))}
          </View>
          {p.speed.avgTimeMs !== null ? (
            <Insight
              icon="time"
              title={t("progSpeed")}
              line={t("progSpeedLine", { s: Math.round(p.speed.avgTimeMs / 1000) })}
              note={
                p.speed.targetTimeMs
                  ? t("progSpeedTarget", { s: Math.round(p.speed.targetTimeMs / 1000) })
                  : undefined
              }
              bad={p.speed.targetTimeMs !== null && p.speed.avgTimeMs > p.speed.targetTimeMs}
            />
          ) : null}
          {p.guesses.guessed ? (
            <Insight
              icon="help-circle"
              title={t("progGuesses")}
              line={t("progGuessLine", { n: p.guesses.guessed, right: p.guesses.guessedRight })}
              note={
                p.guesses.netMarks >= 0
                  ? t("progGuessMarks", { v: marks(p.guesses.netMarks) })
                  : t("progGuessLost", { v: marks(-p.guesses.netMarks) })
              }
              bad={p.guesses.netMarks < 0}
            />
          ) : null}
          {p.changed.changed ? (
            <Insight
              icon="swap-horizontal"
              title={t("progChanged")}
              line={t("progChangedLine", { n: p.changed.changed, wrong: p.changed.endedWrong })}
              bad={p.changed.endedWrong * 2 > p.changed.changed}
            />
          ) : null}
          {p.negative && p.negative.wrong ? (
            <Insight
              icon="remove-circle"
              title={t("progNegative")}
              line={t("progNegativeLine", { v: marks(p.negative.marksLost), n: p.negative.wrong })}
              bad
            />
          ) : null}
        </Card>
      )}

      {/* Revision */}
      {p.revision.due || p.revision.mistakes ? (
        <Card style={{ gap: space[3] }}>
          <SectionTitle>{t("progRevisionTitle")}</SectionTitle>
          <Text color={c.textMuted}>
            {t("progRevisionLine", { due: p.revision.due, mistakes: p.revision.mistakes })}
          </Text>
          <Button
            title={t("progRevisionGo")}
            icon="refresh"
            variant="secondary"
            onPress={() => void startRevision("mistakes", t("progRevisionGo"))}
          />
        </Card>
      ) : null}
      {p.fading.length ? (
        <Card style={{ gap: space[2] }}>
          <SectionTitle hint={t("progFadingHint")}>{t("progFadingTitle")}</SectionTitle>
          <Row style={{ flexWrap: "wrap", gap: space[2] }}>
            {p.fading.map((f) => (
              <Chip key={f.topicId} label={pick(f)} tone="warn" onPress={() => practise(f, true)} />
            ))}
          </Row>
        </Card>
      ) : null}
    </>
  );
}

function Insight({
  icon,
  title,
  line,
  note,
  bad,
}: {
  icon: "time" | "help-circle" | "swap-horizontal" | "remove-circle";
  title: string;
  line: string;
  note?: string;
  bad?: boolean;
}) {
  const { c, space } = useTheme();
  return (
    <Row style={{ gap: space[3], alignItems: "flex-start" }}>
      <Ionicons name={icon} size={22} color={bad ? c.caution : c.accent} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text weight="semibold">{title}</Text>
        <Text variant="caption">{line}</Text>
        {note ? (
          <Text variant="caption" color={bad ? c.caution : c.textMuted}>
            {note}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

// ---- Mock tests -------------------------------------------------------------------------------

function TestsTab({ paperId }: { paperId: string }) {
  const { t, pick } = useT();
  const { c, space } = useTheme();
  const tests = useQuery({
    queryKey: ["progress-tests", paperId],
    queryFn: () => api<TestsProgress>(`/progress/tests?paperId=${paperId}`),
  });
  if (tests.isPending) return <Loading />;
  if (tests.isError) return <ErrorBox error={tests.error} retry={() => tests.refetch()} />;
  const { results, summary } = tests.data;
  if (!summary)
    return (
      <Message
        icon="stopwatch-outline"
        title={t("progTestsNone")}
        body={t("progTestsNoneBody")}
        action={t("progTestsGo")}
        onAction={() => router.push("/mock-tests")}
      />
    );
  const recent = results.slice(-12);
  return (
    <>
      <Rise index={2}>
        <Row style={{ alignItems: "stretch", gap: space[2] }}>
          <Metric label={t("progTestsTaken")} value={String(summary.taken)} />
          <Metric label={t("progTestsBest")} value={`${Math.round(summary.bestPct)}%`} />
          <Metric label={t("progTestsAverage")} value={`${Math.round(summary.averagePct)}%`} />
        </Row>
      </Rise>
      <Rise index={3}>
        <Card style={{ gap: space[3] }}>
          <SectionTitle
            hint={`${t("progTestsPercentile")}: ${Math.round(summary.latestPercentile)}`}
          >
            {t("progTestsTrendTitle")}
          </SectionTitle>
          <View
            style={{ height: 120, flexDirection: "row", alignItems: "flex-end", gap: space[2] }}
          >
            {recent.map((r) => (
              <View key={r.testId} style={{ flex: 1, alignItems: "center", gap: 4 }}>
                <Text variant="caption" weight="bold">
                  {String(Math.round(r.scorePct ?? 0))}
                </Text>
                <View
                  style={{
                    width: "100%",
                    maxWidth: 36,
                    height: Math.max(4, ((r.scorePct ?? 0) / 100) * 92),
                    borderRadius: 6,
                    backgroundColor: (r.scorePct ?? 0) >= 60 ? c.correct : c.accent,
                  }}
                />
              </View>
            ))}
          </View>
          {summary.trend ? (
            <Text weight="semibold">{t(`progTestsTrend${summary.trend}` as Key)}</Text>
          ) : null}
        </Card>
      </Rise>
      {[...results].reverse().map((r, i) => (
        <Rise key={r.testId} index={4 + i}>
          <Card style={{ gap: 4 }}>
            <Row>
              <Text weight="bold" style={{ flex: 1 }} numberOfLines={1}>
                {pick({ nameEn: r.titleEn, nameAs: r.titleAs })}
              </Text>
              <Text variant="caption" color={c.textMuted}>
                {r.date}
              </Text>
            </Row>
            <Text>
              {t("progTestLine", {
                score: t2(r.score),
                max: t2(r.maxScore),
                pct: Math.round(r.scorePct ?? 0),
              })}
            </Text>
            <Row style={{ flexWrap: "wrap", gap: space[2] }}>
              <Chip
                tone="accent"
                label={t("progTestPercentile", { n: Math.round(r.percentile) })}
              />
              {r.rank ? <Chip label={t("progTestRank", { rank: r.rank })} /> : null}
              {r.districtRank ? (
                <Chip label={t("progTestDistrict", { rank: r.districtRank })} />
              ) : null}
              {r.accuracy !== null ? (
                <Chip tone="good" label={`${t("accuracy")} ${Math.round(r.accuracy)}%`} />
              ) : null}
            </Row>
          </Card>
        </Rise>
      ))}
    </>
  );
}

// ---- Fitness ----------------------------------------------------------------------------------

function FitnessTab({ paperId, days }: { paperId: string; days: Period }) {
  const { t } = useT();
  const { c, space } = useTheme();
  const format = useFormatValue();
  const fitness = useQuery({
    queryKey: ["progress-fitness", paperId, days],
    queryFn: () => api<FitnessProgress>(`/progress/fitness?paperId=${paperId}&days=${days}`),
  });
  if (fitness.isPending) return <Loading />;
  if (fitness.isError) return <ErrorBox error={fitness.error} retry={() => fitness.refetch()} />;
  const f = fitness.data;
  const n = Number(days);
  const total = (d: Record<string, number>) => Object.values(d).reduce((a, b) => a + b, 0);
  const distance = total(f.period.distanceM);
  const before = total(f.period.prevDistanceM);
  const weekLabel = (week: string) => week.slice(5).split("-").reverse().join("/");

  const card = (title: string, children: ReactNode, hint?: string) => (
    <Card style={{ gap: space[3] }}>
      <SectionTitle hint={hint}>{title}</SectionTitle>
      {children}
    </Card>
  );

  return (
    <>
      <Rise index={3}>
        {f.pet ? (
          <Card style={{ gap: space[3] }}>
            <SectionTitle>{t("fitnessTitle")}</SectionTitle>
            {f.pet.readiness !== null ? (
              <Text variant="heading" weight="bold" color={c.correct}>
                {t("fitReadiness", { n: f.pet.readiness })}
              </Text>
            ) : null}
            {f.pet.standards.map((s) => (
              <View key={s.id} style={{ gap: 6 }}>
                <Row style={{ justifyContent: "space-between" }}>
                  <Text variant="caption" weight="semibold">
                    {t(`kind${s.kind}` as Key)}
                    {s.gender && f.pet?.genderNeeded ? ` · ${t(`gender${s.gender}` as Key)}` : ""}
                  </Text>
                  <Text variant="caption">
                    {s.best === null
                      ? t("fitNotTried")
                      : s.distanceM !== null
                        ? clock(s.best)
                        : format(s.kind, s.best)}
                    {`  ·  ${t("fitTarget", {
                      v:
                        s.distanceM !== null && s.maxSeconds !== null
                          ? `${s.distanceM} m · ${clock(s.maxSeconds)}`
                          : format(s.kind, s.minValue),
                    })}`}
                  </Text>
                </Row>
                <ProgressBar
                  value={s.ratio}
                  color={s.met ? c.correct : s.ratio < 0.8 ? c.caution : c.accent}
                />
              </View>
            ))}
          </Card>
        ) : (
          <Card>
            <Text color={c.textMuted}>{t("progFitNoPet")}</Text>
          </Card>
        )}
      </Rise>
      <Rise index={4}>
        <Row style={{ alignItems: "stretch", gap: space[2] }}>
          <Metric
            label={t("progFitActive")}
            value={`${f.period.activeDays}/${n}`}
            delta={f.period.activeDays - f.period.prevActiveDays}
            note={t("progPrevPeriod", { v: String(f.period.prevActiveDays), n })}
          />
          <Metric
            label={t("progFitDistance")}
            value={t("unitKm", { n: km(distance) })}
            delta={distance - before}
            note={t("progPrevPeriod", { v: t("unitKm", { n: km(before) }), n })}
          />
          <Metric label={t("progFitWorkouts")} value={String(f.period.workouts)} />
        </Row>
      </Rise>
      {f.period.activeDays === 0 ? (
        <Message
          icon="walk-outline"
          title={t("progFitNone")}
          action={t("progFitGo")}
          onAction={() => router.push("/(tabs)/fitness")}
        />
      ) : (
        <>
          <Rise index={5}>
            {card(
              t("progFitDaily"),
              <DayBars
                days={f.period.series.map((d) => ({ date: d.date, values: [d.distanceM / 1000] }))}
                parts={[{ color: c.correct, label: "km" }]}
              />,
            )}
          </Rise>
          {f.runTrend.map((run, i) => (
            <Rise key={run.distanceM} index={6 + i}>
              {card(
                t("progFitRunTrend", { d: run.distanceM }),
                <View style={{ gap: space[2] }}>
                  {run.weeks.map((w) => (
                    <Row key={w.week} style={{ justifyContent: "space-between" }}>
                      <Text variant="caption" color={c.textMuted}>
                        {t("progWeek", { d: weekLabel(w.week) })}
                      </Text>
                      <Text weight="bold">
                        {w.bestSeconds === null ? "–" : clock(w.bestSeconds)}
                      </Text>
                    </Row>
                  ))}
                </View>,
              )}
            </Rise>
          ))}
          {f.logTrend.length ? (
            <Rise index={8}>
              {card(
                t("progFitLogTrend"),
                <View style={{ gap: space[3] }}>
                  {f.logTrend.map((log) => (
                    <View key={log.kind} style={{ gap: 4 }}>
                      <Text weight="semibold">{t(`kind${log.kind}` as Key)}</Text>
                      <Row style={{ flexWrap: "wrap", gap: space[2] }}>
                        {log.weeks.map((w) => (
                          <Chip
                            key={w.week}
                            tone={w.best === null ? "neutral" : "good"}
                            label={`${weekLabel(w.week)}: ${w.best === null ? "–" : format(log.kind, w.best)}`}
                          />
                        ))}
                      </Row>
                    </View>
                  ))}
                </View>,
              )}
            </Rise>
          ) : null}
        </>
      )}
    </>
  );
}
