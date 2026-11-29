import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState, type ComponentProps } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { Sheet } from "@/components/sheet.tsx";
import {
  Button,
  Card,
  Chip,
  Loading,
  Message,
  ProgressBar,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { km, LOG_KINDS, useFormatValue } from "@/lib/fitness.ts";
import { useTheme } from "@/lib/theme.tsx";
import { useWorkout } from "@/lib/tracker.ts";
import type { FitnessOverview, Gender, PetStandardView } from "@/lib/types.ts";
import { clock, pace } from "@examprep/shared/track";

const KIND_ICON: Record<"RUN" | "WALK" | "CYCLE", ComponentProps<typeof Ionicons>["name"]> = {
  RUN: "flash-outline",
  WALK: "walk-outline",
  CYCLE: "bicycle-outline",
};

function Ring({ value, size = 76, color }: { value: number; size?: number; color: string }) {
  const { c } = useTheme();
  const r = size / 2 - 6;
  const circumference = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={c.surfaceMuted}
          strokeWidth={8}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={8}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference * Math.min(1, value / 100)} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text weight="bold" style={{ fontSize: 19 }}>
        {`${value}%`}
      </Text>
    </View>
  );
}

/**
 * Fitness for everyone: start a run, ride or walk; log jumps and sets; see the week, goals and
 * milestones. For exams with a physical test, readiness against the official standard comes first.
 */
export default function FitnessScreen() {
  const { c, space, radius } = useTheme();
  const { t, lang } = useT();
  const format = useFormatValue();
  const queryClient = useQueryClient();
  const inProgress = useWorkout((s) => s.current);
  const overview = useQuery({
    queryKey: ["fitness"],
    queryFn: () => api<FitnessOverview>("/fitness"),
  });
  const [savingGender, setSavingGender] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const data = overview.data;
  const maxDay = Math.max(1, ...(data?.week.days.map((d) => d.distanceM) ?? [0]));
  const runWeek =
    (data?.week.distanceM.RUN ?? 0) +
    (data?.week.distanceM.WALK ?? 0) +
    (data?.week.distanceM.CYCLE ?? 0);

  async function setGender(gender: Gender) {
    setSavingGender(true);
    try {
      await api("/fitness/profile", { method: "PUT", body: { gender } });
      await queryClient.invalidateQueries({ queryKey: ["fitness"] });
    } finally {
      setSavingGender(false);
    }
  }

  const standardLine = (s: PetStandardView) => {
    const target =
      s.distanceM !== null && s.maxSeconds !== null
        ? `${s.distanceM} m · ${clock(s.maxSeconds)}`
        : format(s.kind, s.minValue);
    const best =
      s.best === null
        ? t("fitNotTried")
        : s.distanceM !== null
          ? clock(s.best)
          : format(s.kind, s.best);
    return { target, best };
  };

  return (
    <Screen>
      <Row style={{ marginTop: space[2], justifyContent: "space-between" }}>
        <Text variant="title" weight="bold">
          {t("fitnessTitle")}
        </Text>
        {data ? (
          <Row style={{ gap: 4 }}>
            <Ionicons name="flame" size={20} color={data.streak ? c.caution : c.textMuted} />
            <Text weight="bold" color={data.streak ? c.caution : c.textMuted}>
              {String(data.streak)}
            </Text>
          </Row>
        ) : null}
      </Row>

      {inProgress ? (
        <Card
          onPress={() => router.push("/run")}
          style={{ borderColor: c.correct, borderWidth: 2 }}
        >
          <Row>
            <Ionicons name="radio-button-on" size={22} color={c.correct} />
            <Text weight="semibold" style={{ flex: 1 }}>
              {t("runNotification")}
            </Text>
            <Text weight="bold">{t("unitKm", { n: km(inProgress.track.distanceM) })}</Text>
          </Row>
        </Card>
      ) : null}

      {overview.isPending ? <Loading /> : null}
      {overview.isError ? (
        <Message
          icon={
            overview.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"
          }
          title={overview.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => overview.refetch()}
        />
      ) : null}

      {data?.pet.map((paper) => {
        const examName =
          (lang === "as" ? (paper.exam.shortNameAs ?? paper.exam.nameAs) : null) ??
          paper.exam.shortNameEn ??
          paper.exam.nameEn;
        return (
          <Card key={paper.paperId} style={{ gap: space[3] }}>
            <Row style={{ gap: space[3] }}>
              {paper.readiness !== null ? <Ring value={paper.readiness} color={c.correct} /> : null}
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading" weight="bold">
                  {t("fitPetTitle", { exam: examName })}
                </Text>
                <Text variant="caption" color={c.textMuted}>
                  {paper.readiness !== null
                    ? t("fitReadiness", { n: paper.readiness }) + " · "
                    : ""}
                  {t("fitReadinessHint")}
                </Text>
              </View>
            </Row>
            {paper.genderNeeded ? (
              <View style={{ gap: space[2] }}>
                <Text variant="caption">{t("fitGenderAsk")}</Text>
                <Row>
                  {(["MALE", "FEMALE"] as const).map((g) => (
                    <Chip
                      key={g}
                      label={t(`gender${g}` as Key)}
                      onPress={() => !savingGender && setGender(g)}
                    />
                  ))}
                </Row>
              </View>
            ) : null}
            {paper.standards.map((s) => {
              const line = standardLine(s);
              return (
                <View key={s.id} style={{ gap: 6 }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Text variant="caption" weight="semibold">
                      {t(`kind${s.kind}` as Key)}
                      {s.gender && paper.genderNeeded ? ` · ${t(`gender${s.gender}` as Key)}` : ""}
                    </Text>
                    <Text variant="caption">
                      <Text variant="caption" weight="bold">
                        {line.best}
                      </Text>
                      {`  ·  ${t("fitTarget", { v: line.target })}`}
                    </Text>
                  </Row>
                  <ProgressBar
                    value={s.ratio}
                    color={s.met ? c.correct : s.ratio < 0.8 ? c.caution : c.accent}
                  />
                </View>
              );
            })}
            {paper.standards[0]?.sourceUrl ? (
              <Pressable
                onPress={() => Linking.openURL(paper.standards[0]!.sourceUrl!)}
                accessibilityRole="link"
              >
                <Text variant="caption" color={c.accent}>
                  {t("notification")}
                </Text>
              </Pressable>
            ) : null}
          </Card>
        );
      })}

      {data && data.pet.length === 0 ? <Text color={c.textMuted}>{t("fitNoPet")}</Text> : null}

      <Row style={{ alignItems: "stretch" }}>
        <Pressable
          onPress={() => router.push({ pathname: "/run", params: { kind: "RUN" } })}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 56,
            borderRadius: radius.card,
            backgroundColor: c.correct,
            opacity: pressed ? 0.85 : 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: space[2],
          })}
        >
          <Ionicons name="play" size={20} color={c.surface} />
          <Text weight="bold" color={c.surface} style={{ fontSize: 16 }}>
            {t("fitStartRun")}
          </Text>
        </Pressable>
        {(["CYCLE", "WALK"] as const).map((kind) => (
          <Pressable
            key={kind}
            onPress={() => router.push({ pathname: "/run", params: { kind } })}
            accessibilityRole="button"
            accessibilityLabel={t(`kind${kind}`)}
            style={{
              width: 56,
              minHeight: 56,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name={KIND_ICON[kind]} size={24} color={c.text} />
          </Pressable>
        ))}
      </Row>

      {data ? (
        <Card>
          <Row style={{ justifyContent: "space-between" }}>
            <Text weight="bold">{t("fitThisWeek", { km: km(runWeek) })}</Text>
            <Text variant="caption" color={c.textMuted}>
              {t("fitActiveDays", { n: data.week.activeDays })}
            </Text>
          </Row>
          <Row style={{ alignItems: "flex-end", height: 84, gap: space[2] }}>
            {data.week.days.map((day) => (
              <View key={day.date} style={{ flex: 1, alignItems: "center", gap: 4 }}>
                <View
                  style={{
                    width: "100%",
                    height: day.distanceM
                      ? Math.max(8, (day.distanceM / maxDay) * 60)
                      : day.active
                        ? 8
                        : 4,
                    borderRadius: 6,
                    backgroundColor: day.distanceM ? c.correct : day.active ? c.accent : c.border,
                  }}
                />
                <Text
                  variant="caption"
                  color={day.date === data.today ? c.text : c.textMuted}
                  style={{ fontSize: 11 }}
                >
                  {new Date(`${day.date}T00:00:00Z`).toLocaleDateString(
                    lang === "as" ? "as-IN" : "en-IN",
                    {
                      weekday: "narrow",
                      timeZone: "UTC",
                    },
                  )}
                </Text>
              </View>
            ))}
          </Row>
          {data.goals
            .filter((g) => g.period === "WEEK")
            .map((g) => (
              <View key={g.kind} style={{ gap: 4 }}>
                <Text variant="caption" color={c.textMuted}>
                  {`${t(`kind${g.kind}` as Key)} · ${t("fitGoal", { v: format(g.kind, g.target) })}`}
                </Text>
                <ProgressBar value={g.progress / g.target} color={c.correct} />
              </View>
            ))}
        </Card>
      ) : null}

      <View style={{ gap: space[2] }}>
        <Text variant="heading" weight="semibold">
          {t("fitLogToday")}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
          {LOG_KINDS.map((kind) => {
            const goal = data?.goals.find((g) => g.kind === kind);
            const today = data?.todayLogs[kind];
            return (
              <Pressable
                key={kind}
                onPress={() => router.push({ pathname: "/fitness-log", params: { kind } })}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  width: "31.5%",
                  minHeight: 84,
                  padding: space[3],
                  gap: 2,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: c.border,
                  backgroundColor: pressed ? c.surfaceMuted : c.surface,
                })}
              >
                <Text variant="caption" weight="semibold" numberOfLines={1}>
                  {t(`kind${kind}` as Key)}
                </Text>
                <Text weight="bold" style={{ fontSize: 18 }} color={today ? c.text : c.textMuted}>
                  {today ? format(kind, today) : "—"}
                </Text>
                <Text
                  variant="caption"
                  color={c.textMuted}
                  numberOfLines={1}
                  style={{ fontSize: 11 }}
                >
                  {goal ? t("fitGoal", { v: format(kind, goal.target) }) : " "}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {data ? (
        <View style={{ gap: space[2] }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Text variant="heading" weight="semibold">
              {t("fitMilestones")}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {t("fitMilestonesDone", {
                n: data.milestones.achieved.length,
                total: data.milestones.total,
              })}
            </Text>
          </Row>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space[2] }}
          >
            {[
              ...data.milestones.achieved.slice(0, 3).map((m) => ({ code: m.code, progress: 1 })),
              ...data.milestones.next,
            ].map((m) => (
              <View
                key={m.code}
                style={{
                  width: 128,
                  padding: space[3],
                  gap: space[1],
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: c.border,
                  backgroundColor: m.progress >= 1 ? c.correctSurface : c.surface,
                }}
              >
                <Ionicons
                  name={m.progress >= 1 ? "checkmark-circle" : "ellipse-outline"}
                  size={22}
                  color={m.progress >= 1 ? c.correct : c.accent}
                />
                <Text variant="caption" weight="bold">
                  {t(`ms${m.code}` as Key)}
                </Text>
                {m.progress < 1 ? <ProgressBar value={m.progress} /> : null}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {data?.recent.length ? (
        <View style={{ gap: space[2] }}>
          <Text variant="heading" weight="semibold">
            {t("fitRecent")}
          </Text>
          {data.recent.map((a) => (
            <Card
              key={a.id}
              onPress={() => router.push({ pathname: "/run-summary", params: { id: a.id } })}
            >
              <Row>
                <Ionicons name={KIND_ICON[a.kind]} size={22} color={c.correct} />
                <View style={{ flex: 1 }}>
                  <Text weight="semibold">{`${t(`kind${a.kind}`)} · ${t("unitKm", { n: km(a.distanceM) })}`}</Text>
                  <Text variant="caption" color={c.textMuted}>
                    {`${a.date} · ${clock(a.movingSeconds)} · ${pace(a.movingSeconds, a.distanceM)} /km`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
              </Row>
            </Card>
          ))}
        </View>
      ) : data ? (
        <Text variant="caption" color={c.textMuted}>
          {t("fitNothingYet")}
        </Text>
      ) : null}

      <Button
        title={`${t("fitWeekGoal")} · ${t("kindRUN")}`}
        variant="ghost"
        icon="flag-outline"
        onPress={() => setGoalOpen(true)}
      />

      <Sheet visible={goalOpen} onClose={() => setGoalOpen(false)}>
        <Text variant="heading" weight="semibold">
          {`${t("fitWeekGoal")} · ${t("kindRUN")}`}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {[5, 10, 15, 20, 30, 50].map((n) => (
            <Chip
              key={n}
              label={t("unitKm", { n })}
              selected={data?.goals.find((g) => g.kind === "RUN")?.target === n * 1000}
              onPress={async () => {
                setGoalOpen(false);
                await api("/fitness/goals", {
                  method: "PUT",
                  body: { kind: "RUN", period: "WEEK", target: n * 1000 },
                }).catch(() => undefined);
                await queryClient.invalidateQueries({ queryKey: ["fitness"] });
              }}
            />
          ))}
        </Row>
      </Sheet>
    </Screen>
  );
}
