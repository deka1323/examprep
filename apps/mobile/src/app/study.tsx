import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, ScrollView, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";

import { Icon3D } from "@/components/icon3d.tsx";
import { Rise, Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ProBadge } from "@/components/pro-badge.tsx";
import { Sheet } from "@/components/sheet.tsx";
import { Button, Chip, Loading, Message, PressableScale, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { useMyExams } from "@/lib/exams.ts";
import { showPro } from "@/lib/pro.ts";
import { startStudy } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";

type Mode = "subjects" | "topics";

interface StudyTopic {
  id: string;
  nameEn: string;
  nameAs: string | null;
  free: number;
  done: number;
  /** Questions attempted in this topic anywhere (Study, daily practice…): what Revise shows. */
  attempted: number;
  /** Basic: not the subject's free topic (Pro opens it). */
  locked: boolean;
}

interface StudySubject {
  id: string;
  nameEn: string;
  nameAs: string | null;
  paperIds: string[];
  free: number;
  done: number;
  attempted: number;
  topics: StudyTopic[];
  /** Basic: the topic chosen in this subject (null until one is opened). */
  freeTopicId: string | null;
  switchAt: string | null;
  canSwitch: boolean;
}

interface StudyCatalog {
  /** Basic: one topic per subject. */
  oneTopic: boolean;
  switchAfterDays: number;
  subjects: StudySubject[];
}

/** A Basic choice to confirm: the first free topic in a subject, or a switch to another. */
interface Choice {
  subject: StudySubject;
  topic: StudyTopic;
  kind: "first" | "switch";
}

/**
 * Study by subject or by topic, for all the student's exams together (subjects and topics
 * merged) or one of them. Each topic opens a fixed set of free questions; Study does not use
 * the day's question allowance.
 */
export default function StudyScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const params = useLocalSearchParams<{ view?: Mode }>();
  const [mode, setMode] = useState<Mode>(params.view ?? "subjects");
  const exams = useMyExams();
  const [scope, setScope] = useState<string>("all");
  const paperIds = scope === "all" ? exams.ids : [scope];
  const catalog = useQuery({
    queryKey: ["study", paperIds.join(",")],
    queryFn: () => api<StudyCatalog>(`/study?papers=${paperIds.join(",")}`),
    enabled: paperIds.length > 0,
  });
  const [starting, setStarting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Subjects with questions to practise first (the order is otherwise the syllabus order).
  const subjects = [...(catalog.data?.subjects ?? [])].sort(
    (a, b) => Number(b.free > 0) - Number(a.free > 0),
  );

  /** Revision for a subject or topic: what the student has attempted there, wrong first. */
  function revise(subject: StudySubject, topic?: StudyTopic) {
    router.push({
      pathname: "/revise",
      params: {
        papers: paperIds.join(","),
        ...(topic ? { topicId: topic.id } : { subjectId: subject.id }),
        title: pick(topic ?? subject),
      },
    });
  }

  const [choice, setChoice] = useState<Choice | null>(null);
  const oneTopic = catalog.data?.oneTopic ?? false;

  async function start(
    key: string,
    subject: StudySubject,
    topic?: StudyTopic,
    confirmed?: "first" | "switch",
  ) {
    if (starting) return;
    // Basic: one topic per subject. Ask before the first choice, and before a switch.
    if (oneTopic && !confirmed) {
      if (topic?.locked) {
        if (subject.canSwitch) setChoice({ subject, topic, kind: "switch" });
        else showPro("STUDY_TOPIC", { switchAt: subject.switchAt, canSwitch: false });
        return;
      }
      if (topic && !subject.freeTopicId) {
        setChoice({ subject, topic, kind: "first" });
        return;
      }
      if (!topic && !subject.freeTopicId) {
        showPro("STUDY_TOPIC", { needsChoice: true });
        return;
      }
    }
    // Every question attempted: Study doesn't repeat them, so go over them in revision.
    if (isComplete(topic ?? subject)) {
      revise(subject, topic);
      return;
    }
    setStarting(key);
    setProblem(null);
    try {
      const ok = await startStudy({
        paperIds,
        subjectId: subject.id,
        topicId: topic?.id,
        title: pick(topic ?? subject),
        switchTopic: confirmed === "switch",
      });
      if (confirmed) await catalog.refetch();
      if (!ok) {
        if ((topic ?? subject).attempted > 0) revise(subject, topic);
        else setProblem(t("studySoon"));
      }
    } catch (error) {
      setProblem(error instanceof Offline ? t("offline") : t("somethingWrong"));
    } finally {
      setStarting(null);
    }
  }

  return (
    <Screen backdrop="sky">
      <PageHeader
        title={t("studyTitle")}
        subtitle={oneTopic ? t("studyHintBasic") : t("studyHint")}
      />
      {exams.papers.length > 1 ? (
        <Rise index={0}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space[2] }}
          >
            <Chip
              label={t("studyAllExams")}
              icon="layers"
              selected={scope === "all"}
              onPress={() => setScope("all")}
            />
            {exams.papers.map((p) => (
              <Chip
                key={p.id}
                label={p.label}
                selected={scope === p.id}
                onPress={() => setScope(p.id)}
              />
            ))}
          </ScrollView>
        </Rise>
      ) : null}
      <Rise index={1}>
        <Segmented
          options={[
            { value: "subjects", label: t("studySubjects") },
            { value: "topics", label: t("studyTopics") },
          ]}
          value={mode}
          onChange={setMode}
        />
      </Rise>

      {problem ? (
        <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
          {problem}
        </Text>
      ) : null}
      {exams.loading || (catalog.isPending && paperIds.length) ? <Loading /> : null}
      {!exams.loading && paperIds.length === 0 ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {catalog.isError ? (
        <Message
          icon={catalog.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={catalog.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => catalog.refetch()}
        />
      ) : null}
      {catalog.data && catalog.data.subjects.length === 0 ? (
        <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[8] }}>
          <Icon3D name="books" size={72} />
          <Text color={c.textMuted} style={{ textAlign: "center" }}>
            {t("studyEmpty")}
          </Text>
        </View>
      ) : null}
      {catalog.data ? (
        <Rise index={2} key={`${scope}-${mode}`}>
          {mode === "subjects" ? (
            <SubjectList
              subjects={subjects}
              starting={starting}
              onStart={start}
              onRevise={revise}
            />
          ) : (
            <TopicList subjects={subjects} starting={starting} onStart={start} onRevise={revise} />
          )}
        </Rise>
      ) : null}
      <Sheet visible={choice !== null} onClose={() => setChoice(null)}>
        {choice ? (
          <>
            <Text variant="heading" weight="bold">
              {choice.kind === "first"
                ? t("studyChooseTitle", { topic: pick(choice.topic) })
                : t("studySwitchTitle", { topic: pick(choice.topic) })}
            </Text>
            <Text color={c.textMuted}>
              {choice.kind === "first"
                ? t("studyChooseText", {
                    subject: pick(choice.subject),
                    days: catalog.data?.switchAfterDays ?? 30,
                  })
                : t("studySwitchText", {
                    old: pick(
                      choice.subject.topics.find((x) => x.id === choice.subject.freeTopicId) ??
                        choice.subject,
                    ),
                    days: catalog.data?.switchAfterDays ?? 30,
                  })}
            </Text>
            <Button
              title={choice.kind === "first" ? t("studyChooseOk") : t("studySwitchOk")}
              onPress={() => {
                const { subject, topic, kind } = choice;
                setChoice(null);
                start(`t-${topic.id}`, subject, topic, kind).catch(() => undefined);
              }}
            />
            <Button
              title={t("proSee")}
              icon="star"
              variant="secondary"
              onPress={() => {
                setChoice(null);
                router.push({ pathname: "/plans", params: { reason: "STUDY_TOPIC" } });
              }}
            />
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}

type Start = (key: string, subject: StudySubject, topic?: StudyTopic) => void;
type Revise = (subject: StudySubject, topic?: StudyTopic) => void;

/** Every free question attempted: tapping it revises instead. */
const isComplete = (x: { free: number; done: number }) => x.free > 0 && x.done >= x.free;

/** "Revise · 12": opens the revision of a subject or topic. */
function RevisePill({
  count,
  color,
  onPress,
}: {
  count: number;
  color: string;
  onPress: () => void;
}) {
  const { space, radius } = useTheme();
  const { t } = useT();
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      scale={0.94}
      accessibilityRole="button"
      accessibilityLabel={t("reviseAction", { n: count })}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        minHeight: 32,
        paddingHorizontal: space[3],
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: color,
      }}
    >
      <Ionicons name="refresh" size={14} color={color} />
      <Text variant="caption" weight="semibold" color={color}>
        {t("reviseAction", { n: count })}
      </Text>
    </PressableScale>
  );
}

/** A small progress circle with a tick once complete. */
function MiniRing({ value, color, size = 36 }: { value: number; color: string; size?: number }) {
  const { c } = useTheme();
  const stroke = 4;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const v = Math.min(1, Math.max(0, value));
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={c.surfaceMuted}
          strokeWidth={stroke}
          fill="none"
        />
        {v > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={color}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${length} ${length}`}
            strokeDashoffset={length * (1 - v)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </Svg>
      {v >= 1 ? <Ionicons name="checkmark" size={16} color={color} /> : null}
    </View>
  );
}

/** One topic: its name, how much of its free set is done, and a tap to practise it. */
function TopicRow({
  subject,
  topic,
  showSubject,
  starting,
  onStart,
  onRevise,
}: {
  subject: StudySubject;
  topic: StudyTopic;
  showSubject?: boolean;
  starting: string | null;
  onStart: Start;
  onRevise: Revise;
}) {
  const { c, space, radius, category } = useTheme();
  const { t, pick } = useT();
  const tint = category(subject.id);
  const key = `t-${topic.id}`;
  const empty = topic.free === 0 && topic.attempted === 0;
  const complete = isComplete(topic);
  // The row and the Revise pill are separate buttons side by side (a button can't hold one).
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
      <PressableScale
        onPress={() => onStart(key, subject, topic)}
        disabled={empty || starting !== null}
        haptics="light"
        accessibilityRole="button"
        accessibilityLabel={`${pick(topic)}, ${
          topic.locked ? t("proLocked") : t("studyDone", { n: topic.done, total: topic.free })
        }`}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: space[3],
          minHeight: 60,
          paddingVertical: space[2],
          paddingHorizontal: space[3],
          borderRadius: radius.lg,
          opacity: empty ? 0.5 : 1,
        }}
        pressedStyle={{ backgroundColor: c.surfaceMuted }}
      >
        <MiniRing value={topic.free ? topic.done / topic.free : 0} color={tint.solid} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="semibold" numberOfLines={2}>
            {pick(topic)}
          </Text>
          <Text variant="caption" color={c.textMuted} numberOfLines={1}>
            {[
              showSubject ? pick(subject) : null,
              topic.free === 0
                ? t("studySoon")
                : topic.locked
                  ? t("studyLockedTopic")
                  : complete
                    ? t("studyComplete")
                    : t("studyDone", { n: topic.done, total: topic.free }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        {starting === key ? (
          <ActivityIndicator color={tint.solid} />
        ) : empty ? null : topic.locked ? (
          <ProBadge />
        ) : (
          <Ionicons
            name={complete ? "refresh-circle" : "play-circle"}
            size={30}
            color={tint.solid}
          />
        )}
      </PressableScale>
      {topic.attempted > 0 && !complete && !topic.locked ? (
        <View style={{ paddingRight: space[2] }}>
          <RevisePill
            count={topic.attempted}
            color={tint.solid}
            onPress={() => onRevise(subject, topic)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Subjects as cards: a tap opens the topics; the play button practises the whole subject. */
function SubjectList({
  subjects,
  starting,
  onStart,
  onRevise,
}: {
  subjects: StudySubject[];
  starting: string | null;
  onStart: Start;
  onRevise: Revise;
}) {
  const { c, space, radius, shadow, category } = useTheme();
  const { t, pick } = useT();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={{ gap: space[3] }}>
      {subjects.map((subject, index) => {
        const tint = category(subject.id);
        const expanded = open === subject.id;
        const key = `s-${subject.id}`;
        const name = pick(subject);
        return (
          <Rise key={subject.id} index={index}>
            <Animated.View
              layout={LinearTransition.springify().damping(18)}
              style={{
                borderRadius: radius.card,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: expanded ? tint.solid : c.border,
                boxShadow: shadow.sm,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[3],
                  padding: space[4],
                }}
              >
                <PressableScale
                  onPress={() => setOpen(expanded ? null : subject.id)}
                  haptics="selection"
                  scale={0.98}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[3] }}
                >
                  <View
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 16,
                      backgroundColor: tint.soft,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text variant="heading" weight="bold" color={tint.onSoft}>
                      {name.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ flex: 1, gap: space[1] }}>
                    <Text weight="bold" numberOfLines={2}>
                      {name}
                    </Text>
                    <Text variant="caption" color={c.textMuted}>
                      {`${t("studyTopicsCount", { n: subject.topics.length })} · ${
                        subject.free === 0
                          ? t("studySoon")
                          : subject.done >= subject.free
                            ? t("studyComplete")
                            : t("studyDone", { n: subject.done, total: subject.free })
                      }`}
                    </Text>
                    <View
                      style={{
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: c.surfaceMuted,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          width: `${subject.free ? Math.round((subject.done / subject.free) * 100) : 0}%`,
                          height: "100%",
                          borderRadius: 3,
                          backgroundColor: tint.solid,
                        }}
                      />
                    </View>
                  </View>
                </PressableScale>
                <PressableScale
                  onPress={() => onStart(key, subject)}
                  disabled={(subject.free === 0 && subject.attempted === 0) || starting !== null}
                  haptics="light"
                  scale={0.9}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("start")}: ${name}`}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: tint.solid,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: subject.free === 0 && subject.attempted === 0 ? 0.4 : 1,
                  }}
                >
                  {starting === key ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : isComplete(subject) ? (
                    <Ionicons name="refresh" size={20} color="#FFFFFF" />
                  ) : (
                    <Ionicons name="play" size={20} color="#FFFFFF" style={{ marginLeft: 2 }} />
                  )}
                </PressableScale>
              </View>
              {expanded ? (
                <Animated.View
                  entering={FadeIn.duration(220)}
                  exiting={FadeOut.duration(120)}
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: c.border,
                    padding: space[2],
                  }}
                >
                  {subject.attempted > 0 ? (
                    <View style={{ alignItems: "flex-start", padding: space[2] }}>
                      <RevisePill
                        count={subject.attempted}
                        color={tint.solid}
                        onPress={() => onRevise(subject)}
                      />
                    </View>
                  ) : null}
                  {subject.topics.map((topic) => (
                    <TopicRow
                      key={topic.id}
                      subject={subject}
                      topic={topic}
                      starting={starting}
                      onStart={onStart}
                      onRevise={onRevise}
                    />
                  ))}
                </Animated.View>
              ) : null}
            </Animated.View>
          </Rise>
        );
      })}
    </View>
  );
}

/** Every topic in one list under its subject, with a search box. */
function TopicList({
  subjects,
  starting,
  onStart,
  onRevise,
}: {
  subjects: StudySubject[];
  starting: string | null;
  onStart: Start;
  onRevise: Revise;
}) {
  const { c, space, radius, category } = useTheme();
  const { t, pick } = useT();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const groups = subjects
    .map((subject) => ({
      subject,
      topics: subject.topics.filter(
        (topic) =>
          !q || pick(topic).toLowerCase().includes(q) || topic.nameEn.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.topics.length);

  return (
    <View style={{ gap: space[3] }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: space[2],
          minHeight: 48,
          paddingHorizontal: space[4],
          borderRadius: radius.pill,
          backgroundColor: c.surface,
          borderWidth: 1,
          borderColor: c.border,
        }}
      >
        <Ionicons name="search" size={18} color={c.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("studySearch")}
          placeholderTextColor={c.textMuted}
          accessibilityLabel={t("studySearch")}
          style={{ flex: 1, color: c.text, fontSize: 16, paddingVertical: space[2] }}
        />
        {query ? (
          <Ionicons
            name="close-circle"
            size={18}
            color={c.textMuted}
            onPress={() => setQuery("")}
          />
        ) : null}
      </View>
      {groups.length === 0 ? (
        <Message title={t("studyNoMatch", { q: query })} icon="search-outline" />
      ) : null}
      {groups.map(({ subject, topics }) => (
        <View key={subject.id} style={{ gap: space[1] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: category(subject.id).solid,
              }}
            />
            <Text variant="label" weight="bold" color={c.textMuted}>
              {pick(subject).toUpperCase()}
            </Text>
          </View>
          <View
            style={{
              borderRadius: radius.card,
              backgroundColor: c.surface,
              borderWidth: 1,
              borderColor: c.border,
              padding: space[1],
            }}
          >
            {topics.map((topic) => (
              <TopicRow
                key={topic.id}
                subject={subject}
                topic={topic}
                starting={starting}
                onStart={onStart}
                onRevise={onRevise}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
