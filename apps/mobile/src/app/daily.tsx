import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { ScoreRing } from "@/components/celebrate.tsx";
import { Icon3D } from "@/components/icon3d.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { Button, Card, HeroCard, Row, Screen, StatTile, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { Offline } from "@/lib/api.ts";
import { useDaily, useDailyReview } from "@/lib/daily.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { startDailyPractice } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";

/**
 * Daily practice: today's goal of mixed questions from the student's exams (one exam chosen:
 * only its questions; several: a mix of all). Once the goal is reached, today's questions can be revised.
 */
export default function DailyScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const exams = useCurrentExam();
  const daily = useDaily();
  const review = useDailyReview();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answered = daily.data?.answered ?? 0;
  const goal = daily.data?.goal ?? 30;
  const done = answered >= goal;
  const items = review.data?.items ?? [];
  const correct = items.filter((i) => i.correct === true).length;
  const graded = items.filter((i) => i.correct !== null).length;
  const several = exams.papers.length > 1;

  async function start() {
    setStarting(true);
    setProblem(null);
    try {
      const ok = await startDailyPractice(exams.ids.length ? exams.ids : null, t("dailyTitle"));
      if (!ok) setProblem(t("practiceNone"));
    } catch (error) {
      setProblem(error instanceof Offline ? t("offline") : t("somethingWrong"));
    } finally {
      setStarting(false);
    }
  }

  return (
    <Screen backdrop={done ? "teal" : "orange"}>
      <PageHeader title={t("dailyTitle")} />
      <Rise index={1}>
        <HeroCard tone={done ? "fit" : "warm"} style={{ gap: space[4] }}>
          <Row style={{ gap: space[4], alignItems: "center" }}>
            <ScoreRing
              value={answered / Math.max(1, goal)}
              size={104}
              label={`${Math.min(answered, goal)}/${goal}`}
            />
            <View style={{ flex: 1, gap: space[1] }}>
              <Text variant="heading" weight="bold">
                {done ? t("dailyDoneTitle") : t("dailyLeft", { n: goal - answered })}
              </Text>
              <Text variant="caption" style={{ opacity: 0.9 }}>
                {several || !exams.current
                  ? t("dailyFromAll")
                  : t("dailyFromOne", { exam: exams.current.label })}
              </Text>
            </View>
            <Icon3D name={done ? "party" : "bullseye"} size={56} />
          </Row>
          {done ? (
            <Text variant="caption" style={{ opacity: 0.95 }}>
              {t("dailyDoneBody")}
            </Text>
          ) : null}
          <Button
            title={
              done
                ? t("dailyRevise")
                : answered
                  ? t("dailyContinue", { n: goal - answered })
                  : t("dailyStart")
            }
            icon={done ? "refresh" : "play"}
            variant="inverse"
            loading={!done && starting}
            onPress={() => (done ? router.push("/daily-review") : void start())}
          />
          {done ? (
            <Button
              title={t("dailyMore")}
              variant="glass"
              loading={starting}
              onPress={() => void start()}
            />
          ) : null}
        </HeroCard>
      </Rise>

      {problem ? (
        <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
          {problem}
        </Text>
      ) : null}

      <Rise index={2}>
        <Row style={{ gap: space[3] }}>
          <StatTile value={answered} label={t("dailyAnswered")} icon="create" tone="accent" />
          <StatTile value={correct} label={t("dailyCorrect")} icon="checkmark" tone="good" />
          <StatTile
            value={graded ? `${Math.round((correct / graded) * 100)}%` : "–"}
            label={t("dailyAccuracy")}
            icon="analytics"
            tone="highlight"
          />
        </Row>
      </Rise>

      <Rise index={3}>
        <Card style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
          <Icon3D name="bulb" size={36} />
          <Text variant="caption" color={c.textMuted} style={{ flex: 1 }}>
            {t("dailyHint")}
          </Text>
        </Card>
      </Rise>
    </Screen>
  );
}
