import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Card, Chip, Loading, Message, ProgressBar, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { PaperDetail, TopicState } from "@/lib/types.ts";

const STATE: Record<TopicState, { key: Key; tone: "neutral" | "good" | "bad" | "warn" }> = {
  NOT_STARTED: { key: "notStarted", tone: "neutral" },
  PRACTISING: { key: "practising", tone: "warn" },
  WEAK: { key: "weak", tone: "bad" },
  STRONG: { key: "strong", tone: "good" },
};

function openSetup(params: {
  paperId: string;
  title: string;
  subjectId?: string;
  topicId?: string;
}) {
  router.push({ pathname: "/practice-setup", params });
}

/** Exam paper → subjects → topics, each with its progress. Any set is at most three taps away. */
export default function PracticeScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const paperId = usePrimaryPaper();
  const [open, setOpen] = useState<string | null>(null);
  const paper = useQuery({
    queryKey: ["paper", paperId],
    queryFn: () => api<PaperDetail>(`/papers/${paperId}`),
    enabled: Boolean(paperId),
  });

  if (!paperId) {
    return (
      <Screen>
        <Message
          title={t("noPaper")}
          action={t("change")}
          onAction={() => router.push("/onboarding")}
        />
      </Screen>
    );
  }
  const data = paper.data;
  const totalTopics = data?.syllabus?.subjects.reduce((n, s) => n + s.topics.length, 0) ?? 0;

  return (
    <Screen>
      <View style={{ gap: 2, marginTop: space[2] }}>
        {data && data.code !== "WRITTEN" ? (
          <Text variant="caption" color={c.textMuted}>
            {pick(data.exam)}
          </Text>
        ) : null}
        <Text variant="title" weight="bold">
          {data ? (data.code === "WRITTEN" ? pick(data.exam) : pick(data)) : t("practiceTitle")}
        </Text>
        {data?.syllabus ? (
          <Text variant="caption" color={c.textMuted}>
            {t("topicsStarted", { n: data.topicsStarted, total: totalTopics })}
          </Text>
        ) : null}
      </View>

      {paper.isPending ? <Loading /> : null}
      {paper.isError ? (
        <Message
          icon={paper.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={paper.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => paper.refetch()}
        />
      ) : null}
      {data && !data.syllabus ? <Message title={t("syllabusNotReady")} /> : null}

      {data?.syllabus ? (
        <>
          <Card
            onPress={() =>
              openSetup({ paperId, title: data.code === "WRITTEN" ? pick(data.exam) : pick(data) })
            }
            style={{ borderColor: c.accent }}
          >
            <Row>
              <Ionicons name="layers-outline" size={24} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{t("wholePaper")}</Text>
                <Text variant="caption" color={c.textMuted}>
                  {t("wholePaperBody")}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
            </Row>
          </Card>

          {data.syllabus.subjects.map((subject) => {
            const expanded = open === subject.id;
            const questions = subject.topics.reduce((n, topic) => n + topic.questions, 0);
            return (
              <Card key={subject.id} style={{ padding: 0, gap: 0 }}>
                <Pressable
                  onPress={() => setOpen(expanded ? null : subject.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  style={{ padding: space[4], gap: space[2] }}
                >
                  <Row>
                    <View style={{ flex: 1 }}>
                      <Text variant="heading" weight="semibold">
                        {pick(subject)}
                      </Text>
                      <Text variant="caption" color={c.textMuted}>
                        {t("topicsStarted", { n: subject.started, total: subject.topics.length })} ·{" "}
                        {t("questionsAvailable", { n: questions })}
                      </Text>
                    </View>
                    <Ionicons
                      name={expanded ? "chevron-up" : "chevron-down"}
                      size={20}
                      color={c.textMuted}
                    />
                  </Row>
                  <ProgressBar value={subject.started / Math.max(1, subject.topics.length)} />
                </Pressable>
                {expanded ? (
                  <View style={{ borderTopWidth: 1, borderTopColor: c.border }}>
                    <Pressable
                      onPress={() =>
                        openSetup({ paperId, subjectId: subject.id, title: pick(subject) })
                      }
                      style={({ pressed }) => ({
                        padding: space[4],
                        backgroundColor: pressed ? c.surfaceMuted : undefined,
                      })}
                      accessibilityRole="button"
                    >
                      <Text weight="semibold" color={c.accent}>
                        {`${t("start")}: ${pick(subject)}`}
                      </Text>
                    </Pressable>
                    {subject.topics.map((topic) => {
                      const state = STATE[topic.progress.state];
                      return (
                        <Pressable
                          key={topic.id}
                          onPress={() =>
                            openSetup({ paperId, topicId: topic.id, title: pick(topic) })
                          }
                          disabled={topic.questions === 0}
                          accessibilityRole="button"
                          style={({ pressed }) => ({
                            minHeight: 56,
                            paddingHorizontal: space[4],
                            paddingVertical: space[3],
                            gap: space[2],
                            borderTopWidth: 1,
                            borderTopColor: c.border,
                            backgroundColor: pressed ? c.surfaceMuted : undefined,
                            opacity: topic.questions === 0 ? 0.5 : 1,
                          })}
                        >
                          <Row>
                            <Text weight="medium" style={{ flex: 1 }}>
                              {pick(topic)}
                            </Text>
                            <Chip label={t(state.key)} tone={state.tone} />
                          </Row>
                          <Row>
                            <View style={{ flex: 1 }}>
                              <ProgressBar
                                value={topic.progress.mastery}
                                color={topic.progress.state === "WEAK" ? c.wrong : undefined}
                              />
                            </View>
                            <Text variant="caption" color={c.textMuted}>
                              {t("questionsAvailable", { n: topic.questions })}
                            </Text>
                          </Row>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </>
      ) : null}
    </Screen>
  );
}
