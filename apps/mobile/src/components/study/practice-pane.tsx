import { Ionicons } from "@expo/vector-icons";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Card, Chip, Loading, Message, ProgressBar, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { startRevision } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { PaperDetail, TopicState } from "@/lib/types.ts";

const STATE: Record<TopicState, { key: Key; tone: "neutral" | "good" | "bad" | "warn" }> = {
  NOT_STARTED: { key: "notStarted", tone: "neutral" },
  PRACTISING: { key: "practising", tone: "warn" },
  WEAK: { key: "weak", tone: "bad" },
  STRONG: { key: "strong", tone: "good" },
};

type Subject = NonNullable<PaperDetail["syllabus"]>["subjects"][number];
type Topic = Subject["topics"][number];

/** One subject across several papers: topics merged, each knowing which papers include it. */
interface MergedSubject extends Omit<Subject, "topics"> {
  paperIds: string[];
  topics: Array<Topic & { paperIds: string[] }>;
}

/** Subjects of several papers merged by subject and topic (progress is per topic anyway). */
export function mergeSubjects(papers: PaperDetail[]): MergedSubject[] {
  const subjects = new Map<string, MergedSubject>();
  for (const paper of papers) {
    for (const subject of paper.syllabus?.subjects ?? []) {
      let merged = subjects.get(subject.id);
      if (!merged) {
        merged = { ...subject, paperIds: [], topics: [] };
        subjects.set(subject.id, merged);
      }
      merged.paperIds.push(paper.id);
      for (const topic of subject.topics) {
        const seen = merged.topics.find((x) => x.id === topic.id);
        if (seen) {
          seen.paperIds.push(paper.id);
          seen.questions = Math.max(seen.questions, topic.questions);
        } else merged.topics.push({ ...topic, paperIds: [paper.id] });
      }
      merged.started = merged.topics.filter((x) => x.progress.state !== "NOT_STARTED").length;
    }
  }
  return [...subjects.values()];
}

function openSetup(params: {
  paperId: string;
  title: string;
  subjectId?: string;
  topicId?: string;
}) {
  router.push({ pathname: "/practice-setup", params });
}

/**
 * Practice by subject and topic, for one paper or all the student's papers at once. Any set is
 * at most three taps away; weak topics and mistakes are one tap.
 */
export function PracticePane({ paperIds }: { paperIds: string[] }) {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const [open, setOpen] = useState<string | null>(null);
  const queries = useQueries({
    queries: paperIds.map((id) => ({
      queryKey: ["paper", id],
      queryFn: () => api<PaperDetail>(`/papers/${id}`),
    })),
  });
  const papers = queries.flatMap((q) => (q.data ? [q.data] : []));
  const pending = queries.some((q) => q.isPending);
  const failed = queries.find((q) => q.isError);
  const subjects = mergeSubjects(papers);
  const single = paperIds.length === 1 ? papers[0] : undefined;
  const weak = subjects.flatMap((s) => s.topics).filter((x) => x.progress.state === "WEAK");
  const notStarted = subjects
    .flatMap((s) => s.topics)
    .filter((x) => x.progress.state === "NOT_STARTED" && x.questions > 0);

  return (
    <View style={{ gap: space[4] }}>
      {pending ? <Loading /> : null}
      {failed ? (
        <Message
          icon={failed.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={failed.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => failed.refetch()}
        />
      ) : null}
      {!pending && papers.length > 0 && subjects.length === 0 ? (
        <Message title={t("syllabusNotReady")} />
      ) : null}

      {subjects.length ? (
        <Row style={{ alignItems: "stretch" }}>
          <Card
            style={{ flex: 1 }}
            onPress={() => {
              const topic = weak[0];
              if (topic)
                openSetup({ paperId: topic.paperIds[0]!, topicId: topic.id, title: pick(topic) });
            }}
            accessibilityLabel={t("weak")}
          >
            <Text variant="title" weight="bold" color={weak.length ? c.wrong : c.textMuted}>
              {String(weak.length)}
            </Text>
            <Text variant="caption" weight="semibold">
              {t("weak")}
            </Text>
          </Card>
          <Card
            style={{ flex: 1 }}
            onPress={() => void startRevision("mistakes", t("showMISTAKES"))}
            accessibilityLabel={t("showMISTAKES")}
          >
            <Ionicons name="refresh" size={24} color={c.accent} />
            <Text variant="caption" weight="semibold">
              {t("showMISTAKES")}
            </Text>
          </Card>
          <Card
            style={{ flex: 1 }}
            onPress={() => {
              const topic = notStarted[0];
              if (topic)
                openSetup({ paperId: topic.paperIds[0]!, topicId: topic.id, title: pick(topic) });
            }}
            accessibilityLabel={t("notStarted")}
          >
            <Text variant="title" weight="bold" color={c.textMuted}>
              {String(notStarted.length)}
            </Text>
            <Text variant="caption" weight="semibold">
              {t("notStarted")}
            </Text>
          </Card>
        </Row>
      ) : null}

      {single?.syllabus ? (
        <Card
          onPress={() =>
            openSetup({
              paperId: single.id,
              title: single.code === "WRITTEN" ? pick(single.exam) : pick(single),
            })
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
      ) : null}

      {paperIds.length > 1 && subjects.length ? (
        <Text variant="caption" color={c.textMuted}>
          {t("studyMerged")}
        </Text>
      ) : null}

      {subjects.map((subject) => {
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
                  {paperIds.length > 1 ? (
                    <Text variant="caption" color={c.accent}>
                      {t("studyInExams", { n: subject.paperIds.length })}
                    </Text>
                  ) : null}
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
                    openSetup({
                      paperId: subject.paperIds[0]!,
                      subjectId: subject.id,
                      title: pick(subject),
                    })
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
                        openSetup({
                          paperId: topic.paperIds[0]!,
                          topicId: topic.id,
                          title: pick(topic),
                        })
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
    </View>
  );
}
