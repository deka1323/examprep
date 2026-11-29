import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Sheet } from "@/components/sheet.tsx";
import {
  Button,
  Card,
  Chip,
  IconButton,
  Loading,
  ProgressBar,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { isBestOf, LOG_KINDS, saveLog, STEP, unitOf, useFormatValue } from "@/lib/fitness.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { LogKind, LogScreenData, WorkoutResult } from "@/lib/types.ts";

const GOALS: Record<"REPS" | "CM" | "SECONDS", number[]> = {
  REPS: [10, 20, 30, 50, 100],
  CM: [100, 120, 300, 350, 400],
  SECONDS: [30, 60, 120, 180],
};

/**
 * Log sets (pull-ups, push-ups…) or tries (jumps) with big ± buttons, like a gym logbook:
 * today's entries, a daily goal, the last 7 days and the best.
 */
export default function FitnessLog() {
  const { c, space } = useTheme();
  const { t } = useT();
  const format = useFormatValue();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ kind?: LogKind }>();
  const [kind, setKind] = useState<LogKind>(params.kind ?? "PULL_UPS");
  const [value, setValue] = useState<Partial<Record<LogKind, number>>>({});
  const [saving, setSaving] = useState(false);
  const [unlocked, setUnlocked] = useState<string[]>([]);
  const [goalOpen, setGoalOpen] = useState(false);
  const screen = useQuery({
    queryKey: ["fitness-log", kind],
    queryFn: () => api<LogScreenData>(`/fitness/logs?kind=${kind}`),
  });
  const data = screen.data;
  const bestOf = isBestOf(kind);
  const unit = unitOf(kind) as "REPS" | "CM" | "SECONDS";
  const step = STEP[kind];
  const current = value[kind] ?? data?.today.at(-1)?.value ?? step.start;
  const total = bestOf
    ? Math.max(0, ...(data?.today.map((e) => e.value) ?? [0]))
    : (data?.today.reduce((n, e) => n + e.value, 0) ?? 0);
  const goal = data?.goal?.target ?? null;
  const maxDay = Math.max(1, ...(data?.days.map((d) => d.value) ?? [0]), goal ?? 0);
  const display = (n: number) =>
    unit === "CM" ? (n / 100).toFixed(2) : unit === "SECONDS" ? format(kind, n) : String(n);
  const unitLabel =
    unit === "CM" ? t("logMetres") : unit === "SECONDS" ? t("logSeconds") : t("logReps");

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["fitness-log", kind] }),
      queryClient.invalidateQueries({ queryKey: ["fitness"] }),
    ]);
  }

  async function add() {
    if (current <= 0) return;
    setSaving(true);
    try {
      const result = (await saveLog(kind, current)) as WorkoutResult | null;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      if (result?.milestones.length) setUnlocked(result.milestones);
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  async function setGoal(target: number) {
    setGoalOpen(false);
    await api("/fitness/goals", { method: "PUT", body: { kind, period: "DAY", target } }).catch(
      () => undefined,
    );
    await refresh();
  }

  const stepper = (delta: number, icon: "remove" | "add", label: string) => (
    <Pressable
      onPress={() => setValue({ ...value, [kind]: Math.max(0, current + delta) })}
      onLongPress={() => setValue({ ...value, [kind]: Math.max(0, current + delta * 5) })}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 68,
        height: 68,
        borderRadius: 34,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: pressed ? c.surfaceMuted : c.surface,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <Ionicons name={icon} size={28} color={c.text} />
    </Pressable>
  );

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <Row style={{ paddingHorizontal: space[2] }}>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="heading" weight="bold">
          {t("fitLogToday")}
        </Text>
      </Row>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{
          gap: space[2],
          paddingHorizontal: space[4],
          paddingBottom: space[2],
        }}
      >
        {LOG_KINDS.map((k) => (
          <Chip
            key={k}
            label={t(`kind${k}` as Key)}
            selected={kind === k}
            onPress={() => setKind(k)}
          />
        ))}
      </ScrollView>
      <ScrollView contentContainerStyle={{ padding: space[4], gap: space[4] }}>
        {screen.isPending ? <Loading /> : null}

        <Card>
          <Row style={{ justifyContent: "space-between" }}>
            <Text weight="bold">
              {goal
                ? bestOf
                  ? `${t("logBest", { v: format(kind, total || null) })} · ${t("fitGoal", { v: format(kind, goal) })}`
                  : t("logGoalProgress", { n: display(total), goal: display(goal) })
                : `${t("logToday")}: ${total ? format(kind, total) : "—"}`}
            </Text>
            <Button
              title={goal ? t("change") : t("fitSetGoal")}
              variant="ghost"
              onPress={() => setGoalOpen(true)}
            />
          </Row>
          {goal ? (
            <ProgressBar value={total / goal} color={total >= goal ? c.correct : undefined} />
          ) : null}
          {goal && total >= goal ? (
            <Text variant="caption" weight="bold" color={c.correct}>
              {t("logGoalReached")}
            </Text>
          ) : null}
          <Text variant="caption" color={c.textMuted}>
            {[
              data?.best ? t("logBest", { v: format(kind, data.best) }) : null,
              data?.bestDay ? t("logBestDay", { v: format(kind, data.bestDay) }) : null,
            ]
              .filter(Boolean)
              .join(" · ") || " "}
          </Text>
        </Card>

        {unlocked.map((code) => (
          <Card
            key={code}
            style={{ backgroundColor: c.cautionSurface, borderColor: c.cautionSurface }}
          >
            <Row>
              <Ionicons name="ribbon-outline" size={24} color={c.caution} />
              <Text weight="bold" color={c.caution} style={{ flex: 1 }}>
                {t("sumMilestone", { name: t(`ms${code}` as Key) })}
              </Text>
            </Row>
          </Card>
        ))}

        <Card style={{ alignItems: "center", gap: space[3], paddingVertical: space[5] }}>
          <Text variant="caption" weight="bold" color={c.textMuted}>
            {`${(bestOf ? t("logAttemptN", { n: (data?.today.length ?? 0) + 1 }) : t("logSetN", { n: (data?.today.length ?? 0) + 1 })).toUpperCase()} · ${unitLabel.toUpperCase()}`}
          </Text>
          <Row style={{ gap: space[6] }}>
            {stepper(-step.step, "remove", "−")}
            <Text
              weight="bold"
              style={{
                fontSize: 56,
                lineHeight: 64,
                minWidth: 110,
                textAlign: "center",
                fontVariant: ["tabular-nums"],
              }}
            >
              {display(current)}
            </Text>
            {stepper(step.step, "add", "+")}
          </Row>
          <Button
            title={bestOf ? t("logAddAttempt") : t("logAddSet")}
            onPress={add}
            loading={saving}
            style={{ alignSelf: "stretch", backgroundColor: c.correct, borderColor: c.correct }}
          />
        </Card>

        {data?.today.length ? (
          <Card style={{ gap: 0, paddingVertical: space[1] }}>
            {data.today.map((entry, i) => (
              <Row
                key={entry.id}
                style={{
                  minHeight: 48,
                  borderBottomWidth: i < data.today.length - 1 ? 1 : 0,
                  borderBottomColor: c.surfaceMuted,
                }}
              >
                <Text color={c.textMuted} style={{ width: 70 }}>
                  {bestOf ? t("logAttemptN", { n: i + 1 }) : t("logSetN", { n: i + 1 })}
                </Text>
                <Text weight="bold" style={{ flex: 1 }}>
                  {format(kind, entry.value)}
                </Text>
                <Text variant="caption" color={c.textMuted}>
                  {new Date(entry.loggedAt).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </Text>
                <IconButton
                  icon="trash-outline"
                  label={t("runDiscard")}
                  onPress={async () => {
                    await api(`/fitness/logs/${entry.id}`, { method: "DELETE" }).catch(
                      () => undefined,
                    );
                    await refresh();
                  }}
                />
              </Row>
            ))}
          </Card>
        ) : null}

        {data ? (
          <Card>
            <Text weight="bold">{t("logLast7")}</Text>
            <Row style={{ alignItems: "flex-end", height: 80, gap: space[2] }}>
              {data.days.map((d, i) => (
                <View
                  key={d.date}
                  style={{
                    flex: 1,
                    height: d.value ? Math.max(6, (d.value / maxDay) * 72) : 4,
                    borderRadius: 6,
                    backgroundColor: d.value
                      ? i === data.days.length - 1
                        ? c.correct
                        : c.correctSurface
                      : c.border,
                  }}
                />
              ))}
            </Row>
            <Text variant="caption" color={c.textMuted}>
              {bestOf ? t("logTipJump") : t("logTipReps")}
            </Text>
          </Card>
        ) : null}
      </ScrollView>

      <Sheet visible={goalOpen} onClose={() => setGoalOpen(false)}>
        <Text variant="heading" weight="semibold">
          {`${t("logDailyGoal")} · ${t(`kind${kind}` as Key)}`}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {GOALS[unit].map((n) => (
            <Chip
              key={n}
              label={format(kind, n)}
              selected={goal === n}
              onPress={() => void setGoal(n)}
            />
          ))}
        </Row>
        {goal ? (
          <Button
            title={t("runDiscard")}
            variant="secondary"
            onPress={async () => {
              setGoalOpen(false);
              await api(`/fitness/goals/${kind}`, { method: "DELETE" }).catch(() => undefined);
              await refresh();
            }}
          />
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}
