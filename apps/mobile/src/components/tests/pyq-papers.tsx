import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { featureColors, IconTile } from "@/components/feature-tile.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import {
  Gradient,
  Loading,
  Message,
  PressableScale,
  ProgressBar,
  Row,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { startPyq } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";

interface PyqYear {
  year: number;
  questions: number;
  answered: number;
}

/**
 * Previous years' papers of one exam: a summary, then a grid of years (newest first, the
 * latest tagged) showing how far each is practised. A tap practises that year's paper.
 */
export function PyqPapers({
  paperId,
  label,
  heading,
}: {
  paperId: string;
  label: string;
  /** The banner's title in place of "Previous papers" (the exam's name, when listing several). */
  heading?: string;
}) {
  const { c, space, radius, shadow } = useTheme();
  const { t } = useT();
  const [starting, setStarting] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const years = useQuery({
    queryKey: ["pyq", paperId],
    queryFn: () => api<PyqYear[]>(`/papers/${paperId}/pyq`),
  });

  async function start(year: number) {
    if (starting !== null) return;
    setStarting(year);
    setProblem(null);
    try {
      const ok = await startPyq(paperId, year, `${label} · ${year}`);
      if (!ok) setProblem(t("practiceNone"));
    } catch (error) {
      setProblem(error instanceof Offline ? t("offline") : t("somethingWrong"));
    } finally {
      setStarting(null);
    }
  }

  const list = [...(years.data ?? [])].sort((a, b) => b.year - a.year);
  const questions = list.reduce((n, y) => n + y.questions, 0);
  const answered = list.reduce((n, y) => n + Math.min(y.answered, y.questions), 0);
  const share = questions ? answered / questions : 0;
  const rows: PyqYear[][] = [];
  for (let i = 0; i < list.length; i += 2) rows.push(list.slice(i, i + 2));

  return (
    <View style={{ gap: space[4] }}>
      <Rise index={0}>
        <View
          style={{
            borderRadius: radius.card,
            padding: space[5],
            gap: space[3],
            overflow: "hidden",
            boxShadow: shadow.md,
          }}
        >
          <Gradient colors={featureColors.sky} />
          <Row style={{ gap: space[3], alignItems: "center" }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="heading" weight="bold" color="#FFFFFF">
                {heading ?? t("testsSegPyq")}
              </Text>
              <Text variant="caption" color="#FFFFFF" style={{ opacity: 0.9 }}>
                {list.length ? t("pyqSummary", { papers: list.length, questions }) : t("pyqHint")}
              </Text>
            </View>
            <Icon3D name="scroll" size={64} />
          </Row>
          {list.length ? (
            <View style={{ gap: space[1] }}>
              <Text variant="caption" weight="semibold" color="#FFFFFF">
                {t("pyqPractised", { n: Math.round(share * 100) })}
              </Text>
              <ProgressBar value={share} color="#FFFFFF" trackColor="rgba(255,255,255,0.3)" />
            </View>
          ) : null}
        </View>
      </Rise>

      {problem ? (
        <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
          {problem}
        </Text>
      ) : null}
      {years.isPending ? <Loading /> : null}
      {years.isError ? (
        <Message
          icon={years.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={years.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => years.refetch()}
        />
      ) : null}
      {years.data?.length === 0 ? (
        <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[6] }}>
          <IconTile art="scroll" color="sky" size={72} />
          <Text color={c.textMuted} style={{ textAlign: "center" }}>
            {t("pyqEmpty")}
          </Text>
        </View>
      ) : null}

      {rows.map((row, r) => (
        <Row key={row[0]!.year} style={{ gap: space[3], alignItems: "stretch" }}>
          {row.map((y, i) => {
            const part = Math.min(1, y.answered / Math.max(1, y.questions));
            const complete = part >= 1;
            const latest = r === 0 && i === 0;
            return (
              <Rise key={y.year} index={r * 2 + i + 1} style={{ flex: 1 }}>
                <PressableScale
                  onPress={() => void start(y.year)}
                  disabled={starting !== null}
                  haptics="light"
                  scale={0.96}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("pyqYear", { year: y.year })}, ${t("pyqQuestions", { n: y.questions })}`}
                  style={{
                    flex: 1,
                    padding: space[4],
                    gap: space[2],
                    borderRadius: radius.card,
                    backgroundColor: c.surface,
                    borderWidth: 1,
                    borderColor: latest ? featureColors.sky[0] : c.border,
                    boxShadow: shadow.sm,
                  }}
                  pressedStyle={{ backgroundColor: c.surfaceMuted }}
                >
                  <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
                    <View
                      style={{
                        paddingHorizontal: space[2],
                        paddingVertical: 2,
                        borderRadius: radius.pill,
                        backgroundColor: complete
                          ? c.correctSurface
                          : latest
                            ? `${featureColors.sky[1]}33`
                            : part > 0
                              ? c.cautionSurface
                              : c.surfaceMuted,
                      }}
                    >
                      <Text
                        variant="caption"
                        weight="bold"
                        style={{ fontSize: 11 }}
                        color={
                          complete
                            ? c.correct
                            : latest
                              ? featureColors.sky[0]
                              : part > 0
                                ? c.caution
                                : c.textMuted
                        }
                      >
                        {complete
                          ? t("pyqDone")
                          : part > 0
                            ? t("pyqPercent", { n: Math.round(part * 100) })
                            : latest
                              ? t("pyqLatest")
                              : t("pyqNew")}
                      </Text>
                    </View>
                    {starting === y.year ? (
                      <ActivityIndicator color={featureColors.sky[0]} />
                    ) : (
                      <Ionicons
                        name={complete ? "checkmark-circle" : "play-circle"}
                        size={26}
                        color={complete ? c.correct : featureColors.sky[0]}
                      />
                    )}
                  </Row>
                  <Text
                    weight="bold"
                    style={{ fontSize: 30, lineHeight: 36, fontVariant: ["tabular-nums"] }}
                  >
                    {String(y.year)}
                  </Text>
                  <Text variant="caption" color={c.textMuted}>
                    {y.questions === 1
                      ? t("pyqQuestionOne")
                      : t("pyqQuestions", { n: y.questions })}
                  </Text>
                  <ProgressBar value={part} height={6} color={complete ? c.correct : undefined} />
                </PressableScale>
              </Rise>
            );
          })}
          {row.length === 1 ? <View style={{ flex: 1 }} /> : null}
        </Row>
      ))}

      {list.length ? (
        <Rise index={list.length + 1}>
          <PressableScale
            onPress={() => router.push("/mock-tests")}
            haptics="light"
            accessibilityRole="button"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space[3],
              padding: space[4],
              borderRadius: radius.card,
              backgroundColor: `${featureColors.violet[1]}22`,
            }}
          >
            <Icon3D name="stopwatch" size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="bold">{t("pyqTipTitle")}</Text>
              <Text variant="caption" color={c.textMuted}>
                {t("pyqTipBody")}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
          </PressableScale>
        </Rise>
      ) : null}
    </View>
  );
}
