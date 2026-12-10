import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Share, View } from "react-native";

import { ShareButton } from "@/components/share-card.tsx";
import { Button, Card, IconButton, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError } from "@/lib/api.ts";
import { showPro } from "@/lib/pro.ts";
import { when } from "@/lib/format.ts";
import { openSession } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { ChallengeView } from "@/lib/types.ts";

const MEDAL = ["#C9A227", "#9AA3AE", "#B07A4A"];

/** A "beat my score" challenge: who set it, play it once, see how everyone did. */
export default function ChallengeScreen() {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const { code } = useLocalSearchParams<{ code: string }>();
  const challenge = useQuery({
    queryKey: ["challenge", code],
    queryFn: () => api<ChallengeView>(`/challenges/${code}`),
    staleTime: 0,
  });
  const data = challenge.data;
  const mine = data?.board.find((row) => row.isMe);
  const notFound = challenge.error instanceof ApiError && challenge.error.status === 404;

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton
          icon="chevron-back"
          label={t("close")}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/quizzes"))}
        />
        <Text variant="title" weight="bold" style={{ flex: 1 }}>
          {data ? t("challengeFrom", { name: data.creator }) : t("challengeTitle")}
        </Text>
      </Row>
      {challenge.isPending ? <Loading /> : null}
      {notFound ? <Message title={t("liveNotFound")} icon="alert-circle-outline" /> : null}
      {data ? (
        <>
          <Card>
            <Row>
              <Ionicons name="trophy-outline" size={24} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{t("questionsAvailable", { n: data.questionCount })}</Text>
                <Text variant="caption" color={c.textMuted}>
                  {data.open
                    ? t("challengeExpires", { date: when(data.expiresAt, lang) })
                    : t("challengeClosed")}
                </Text>
              </View>
            </Row>
            {data.questions ? (
              <Button
                title={t("challengePlay")}
                icon="play"
                onPress={() =>
                  openSession({
                    kind: "QUIZ",
                    title: t("challengeFrom", { name: data.creator }),
                    questions: data.questions!,
                    quizId: data.quizId,
                    examPaperId: data.examPaperId,
                    challengeCode: data.inviteCode,
                  })
                }
              />
            ) : data.played ? (
              <Text color={c.textMuted}>{t("challengePlayed")}</Text>
            ) : data.limited ? (
              <Button
                title={t("challengePlay")}
                icon="lock-closed"
                variant="secondary"
                onPress={() => showPro("QUIZ_LIMIT", data.limited!)}
              />
            ) : null}
            {data.open && mine ? (
              <ShareButton
                title={t("challengeShare")}
                data={{
                  kind: "challenge",
                  correct: mine.correct,
                  total: mine.total,
                  code: data.inviteCode,
                }}
                message={t("challengeShareText", { code: data.inviteCode })}
              />
            ) : data.open ? (
              <Button
                title={t("challengeShare")}
                variant="secondary"
                icon="share-social-outline"
                onPress={() =>
                  Share.share({ message: t("challengeShareText", { code: data.inviteCode }) })
                }
              />
            ) : null}
          </Card>
          <Card>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {t("challengeBoard")}
            </Text>
            {data.board.length === 0 ? (
              <Text color={c.textMuted}>{t("challengeEmpty")}</Text>
            ) : null}
            {data.board.map((row) => (
              <Row
                key={`${row.rank}-${row.name}`}
                style={{
                  minHeight: 48,
                  backgroundColor: row.isMe ? c.surfaceMuted : undefined,
                  borderRadius: 12,
                  paddingHorizontal: space[2],
                }}
              >
                <View style={{ width: 32, alignItems: "center" }}>
                  {row.rank <= 3 ? (
                    <Ionicons name="medal" size={20} color={MEDAL[row.rank - 1]} />
                  ) : (
                    <Text color={c.textMuted}>{String(row.rank)}</Text>
                  )}
                </View>
                <Text weight={row.isMe ? "bold" : "medium"} style={{ flex: 1 }}>
                  {row.name}
                </Text>
                <Text weight="semibold">
                  {t("challengeCorrect", { c: row.correct, t: row.total })}
                </Text>
              </Row>
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
