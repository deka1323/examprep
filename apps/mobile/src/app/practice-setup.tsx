import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, Chip, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline, PaymentRequired } from "@/lib/api.ts";
import { offlineSet } from "@/lib/pack.ts";
import { openSession } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Mode, Question } from "@/lib/types.ts";

const MODES: Mode[] = ["ADAPTIVE", "EASY", "MEDIUM", "HARD", "MIXED"];
const COUNTS = [5, 10, 20, 30];

export default function PracticeSetup() {
  const { c, space } = useTheme();
  const { t } = useT();
  const params = useLocalSearchParams<{
    paperId: string;
    subjectId?: string;
    topicId?: string;
    title: string;
  }>();
  const [mode, setMode] = useState<Mode>("ADAPTIVE");
  const [count, setCount] = useState(10);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function start() {
    setLoading(true);
    setProblem(null);
    try {
      const set = await api<{ questions: Question[]; unseen: number }>("/practice", {
        method: "POST",
        body: {
          examPaperId: params.paperId,
          ...(params.subjectId ? { subjectId: params.subjectId } : {}),
          ...(params.topicId ? { topicId: params.topicId } : {}),
          mode,
          count,
        },
      });
      if (set.questions.length === 0) {
        setProblem(t("noQuestions"));
        return;
      }
      router.back();
      openSession({
        kind: "PRACTICE",
        title: params.title,
        questions: set.questions,
        examPaperId: params.paperId,
        subjectId: params.subjectId ?? null,
        topicId: params.topicId ?? null,
        mode,
      });
    } catch (error) {
      // Today's free questions are used up: the paywall has opened.
      if (error instanceof PaymentRequired) return;
      if (!(error instanceof Offline)) {
        setProblem(t("somethingWrong"));
        return;
      }
      // No connection: practise from the questions saved on the phone.
      const questions = offlineSet({
        paperId: params.paperId,
        subjectId: params.subjectId,
        topicId: params.topicId,
        mode,
        count,
      });
      if (questions.length === 0) {
        setProblem(t("offlineEmpty"));
        return;
      }
      router.back();
      openSession({
        kind: "PRACTICE",
        title: params.title,
        questions,
        examPaperId: params.paperId,
        subjectId: params.subjectId ?? null,
        topicId: params.topicId ?? null,
        mode,
        offline: true,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={{ gap: 2 }}>
        <Text variant="caption" color={c.textMuted}>
          {t("setupTitle")}
        </Text>
        <Text variant="title" weight="bold">
          {params.title}
        </Text>
      </View>
      <View style={{ gap: space[2] }}>
        <Text variant="label" weight="semibold">
          {t("difficulty")}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {MODES.map((m) => (
            <Chip key={m} label={t(`mode${m}`)} selected={mode === m} onPress={() => setMode(m)} />
          ))}
        </Row>
        {mode === "ADAPTIVE" ? (
          <Text variant="caption" color={c.textMuted}>
            {t("modeAdaptiveHint")}
          </Text>
        ) : null}
      </View>
      <View style={{ gap: space[2] }}>
        <Text variant="label" weight="semibold">
          {t("howMany")}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {COUNTS.map((n) => (
            <Chip key={n} label={String(n)} selected={count === n} onPress={() => setCount(n)} />
          ))}
        </Row>
      </View>
      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}
      <Button title={t("start")} onPress={start} loading={loading} icon="play" />
      <Button title={t("close")} variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
