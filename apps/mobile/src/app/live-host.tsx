import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Button, Chip, IconButton, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";

/** A live quiz on the host's exam: how many questions and how long for each. */
export default function LiveHost() {
  const { space } = useTheme();
  const { t } = useT();
  const paperId = usePrimaryPaper();
  const [count, setCount] = useState(10);
  const [seconds, setSeconds] = useState(20);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setProblem(null);
    try {
      const game = await api<{ joinCode: string }>("/live", {
        method: "POST",
        body: {
          ...(paperId ? { examPaperId: paperId } : {}),
          questionCount: count,
          perQuestionSec: seconds,
        },
      });
      router.replace({ pathname: "/live", params: { code: game.joinCode } });
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.code === "TOO_FEW_QUESTIONS"
          ? t("liveTooFew")
          : t("somethingWrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold">
          {t("hostLive")}
        </Text>
      </Row>
      <View style={{ gap: space[2] }}>
        <Text variant="label" weight="semibold">
          {t("liveQuestions")}
        </Text>
        <Row>
          {[5, 10, 15, 20].map((n) => (
            <Chip key={n} label={String(n)} selected={count === n} onPress={() => setCount(n)} />
          ))}
        </Row>
      </View>
      <View style={{ gap: space[2] }}>
        <Text variant="label" weight="semibold">
          {t("liveSeconds")}
        </Text>
        <Row>
          {[10, 20, 30, 45].map((n) => (
            <Chip
              key={n}
              label={String(n)}
              selected={seconds === n}
              onPress={() => setSeconds(n)}
            />
          ))}
        </Row>
      </View>
      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}
      <Button title={t("liveCreate")} icon="people" loading={busy} onPress={create} />
    </Screen>
  );
}
