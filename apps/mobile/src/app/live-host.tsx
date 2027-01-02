import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { PageHeader } from "@/components/page-header.tsx";
import { SearchableSelect } from "@/components/select-search.tsx";
import { Button, Card, Chip, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError, Offline, PaymentRequired } from "@/lib/api.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { PaperDetail } from "@/lib/types.ts";

const COUNTS = [5, 10, 15, 20];
const SECONDS = [10, 20, 30, 45];
/** The server needs at least this many questions for a game. */
const MIN_QUESTIONS = 3;
/** Each question is followed by a short look at the answer. */
const REVEAL_SECONDS = 5;

/**
 * Hosting a live quiz: the exam, then (only if the host wants) a subject and a topic of it, how
 * many questions and how long for each. Everything has a default, so one tap is enough.
 */
export default function LiveHost() {
  const { c } = useTheme();
  const { t, pick } = useT();
  const exams = useCurrentExam();
  const [chosenPaper, setChosenPaper] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [topicId, setTopicId] = useState<string | null>(null);
  const [count, setCount] = useState(10);
  const [seconds, setSeconds] = useState(20);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // An exam without a syllabus yet has no questions to play.
  const ready = exams.papers.filter((p) => p.ready);
  const paper =
    ready.find((p) => p.id === chosenPaper) ??
    ready.find((p) => p.id === exams.single?.id) ??
    ready[0] ??
    null;
  const detail = useQuery({
    queryKey: ["paper", paper?.id],
    queryFn: () => api<PaperDetail>(`/papers/${paper!.id}`),
    enabled: paper !== null,
  });
  const subjects = (detail.data?.syllabus?.subjects ?? [])
    .map((s) => ({ ...s, available: s.topics.reduce((n, topic) => n + topic.questions, 0) }))
    .filter((s) => s.available >= MIN_QUESTIONS);
  const subject = subjects.find((s) => s.id === subjectId) ?? null;
  const topic = subject?.topics.find((x) => x.id === topicId) ?? null;
  // Topics that can be played first; the rest keep the syllabus order.
  const topics = [...(subject?.topics ?? [])].sort(
    (x, y) => Number(y.questions >= MIN_QUESTIONS) - Number(x.questions >= MIN_QUESTIONS),
  );
  // A small topic gives a shorter game: say so before it's created.
  const available = topic?.questions ?? subject?.available ?? null;
  const playing = available === null ? count : Math.min(count, available);
  const minutes = Math.max(1, Math.round((playing * (seconds + REVEAL_SECONDS)) / 60));

  function choosePaper(id: string) {
    setChosenPaper(id);
    chooseSubject(null);
  }
  function chooseSubject(id: string | null) {
    setSubjectId(id);
    setTopicId(null);
    setProblem(null);
  }

  async function create() {
    if (!paper) return;
    setBusy(true);
    setProblem(null);
    try {
      const game = await api<{ joinCode: string }>("/live", {
        method: "POST",
        body: {
          examPaperId: paper.id,
          ...(subject ? { subjectId: subject.id } : {}),
          ...(topic ? { topicId: topic.id } : {}),
          questionCount: count,
          perQuestionSec: seconds,
        },
      });
      router.replace({ pathname: "/live", params: { code: game.joinCode } });
    } catch (error) {
      // The plan's quizzes are used up: the Pro sheet has opened.
      if (error instanceof PaymentRequired) return;
      setProblem(
        error instanceof Offline
          ? t("liveOffline")
          : error instanceof ApiError && error.code === "TOO_FEW_QUESTIONS"
            ? t("liveTooFew")
            : t("somethingWrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  if (exams.loading) return <Loading />;
  if (!paper)
    return (
      <Screen edges={["top", "bottom"]}>
        <PageHeader title={t("hostLive")} />
        {exams.error ? (
          <Message
            icon="alert-circle-outline"
            title={exams.error instanceof Offline ? t("liveOffline") : t("somethingWrong")}
            action={t("retry")}
            onAction={() => void exams.refetch()}
          />
        ) : (
          <Message
            title={exams.papers.length ? t("liveTooFew") : t("feedChooseExams")}
            action={t("change")}
            onAction={() => router.push("/my-exams")}
          />
        )}
      </Screen>
    );

  return (
    <Screen edges={["top", "bottom"]}>
      <PageHeader title={t("hostLive")} subtitle={t("liveHostHint")} />

      <Section title={t("liveExam")}>
        {ready.length > 1 ? (
          <Row style={{ flexWrap: "wrap" }}>
            {ready.map((p) => (
              <Chip
                key={p.id}
                label={p.label}
                selected={p.id === paper.id}
                onPress={() => choosePaper(p.id)}
              />
            ))}
          </Row>
        ) : (
          <Row>
            <Ionicons name="school" size={18} color={c.accent} />
            <Text weight="semibold" style={{ flex: 1 }}>
              {paper.label}
            </Text>
          </Row>
        )}
      </Section>

      {subjects.length > 0 ? (
        <Section title={t("liveSubject")} note={t("liveOptional")}>
          <Row style={{ flexWrap: "wrap" }}>
            <Chip
              label={t("liveAllSubjects")}
              selected={!subject}
              onPress={() => chooseSubject(null)}
            />
            {subjects.map((s) => (
              <Chip
                key={s.id}
                label={pick(s)}
                selected={s.id === subject?.id}
                onPress={() => chooseSubject(s.id)}
              />
            ))}
          </Row>
        </Section>
      ) : detail.isPending ? (
        <Text variant="caption" color={c.textMuted}>
          {t("liveSubjectsLoading")}
        </Text>
      ) : null}

      {subject && subject.topics.length > 1 ? (
        <Section title={t("liveTopic")} note={t("liveOptional")}>
          <SearchableSelect
            value={topic?.id ?? ""}
            icon="book-outline"
            focusSearch={false}
            options={[
              { id: "", label: t("liveAllTopics") },
              ...topics.map((x) => ({
                id: x.id,
                label: pick(x),
                keywords: [x.nameEn, x.nameAs ?? ""].filter(Boolean),
                hint:
                  x.questions < MIN_QUESTIONS
                    ? t("liveTopicSoon")
                    : t("liveTopicCount", { n: x.questions }),
                disabled: x.questions < MIN_QUESTIONS,
              })),
            ]}
            onChange={(id) => setTopicId(id || null)}
            placeholder={t("liveAllTopics")}
            searchPlaceholder={t("studySearch")}
            emptyText={t("liveTopicNone")}
            accessibilityLabel={t("liveTopic")}
          />
        </Section>
      ) : null}

      <Section title={t("liveQuestions")}>
        <Row style={{ flexWrap: "wrap" }}>
          {COUNTS.map((n) => (
            <Chip key={n} label={String(n)} selected={count === n} onPress={() => setCount(n)} />
          ))}
        </Row>
      </Section>

      <Section title={t("liveSeconds")}>
        <Row style={{ flexWrap: "wrap" }}>
          {SECONDS.map((n) => (
            <Chip
              key={n}
              label={t("liveSecondsShort", { n })}
              selected={seconds === n}
              onPress={() => setSeconds(n)}
            />
          ))}
        </Row>
      </Section>

      <Card>
        <Text variant="caption" weight="semibold" color={c.textMuted}>
          {t("liveYourGame")}
        </Text>
        <Text weight="bold">
          {[paper.label, topic ? pick(topic) : subject ? pick(subject) : t("liveAllSubjects")].join(
            " · ",
          )}
        </Text>
        <Text>{t("liveSummary", { n: playing, s: seconds, m: minutes })}</Text>
        {playing < count ? (
          <Text variant="caption" color={c.caution}>
            {t("liveFewer", { n: playing })}
          </Text>
        ) : null}
        <Text variant="caption" color={c.textMuted}>
          {t("liveFairHint")}
        </Text>
      </Card>

      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}
      <Button title={t("liveCreate")} icon="people" loading={busy} onPress={create} />
    </Screen>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  /** A quiet word beside the title, e.g. "Optional". */
  note?: string;
  children: ReactNode;
}) {
  const { c, space } = useTheme();
  return (
    <View style={{ gap: space[2] }}>
      <Row>
        <Text variant="label" weight="semibold">
          {title}
        </Text>
        {note ? (
          <Text variant="caption" color={c.textMuted}>
            {note}
          </Text>
        ) : null}
      </Row>
      {children}
    </View>
  );
}
