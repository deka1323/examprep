import { Ionicons } from "@expo/vector-icons";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { mergeSubjects } from "@/components/study/practice-pane.tsx";
import { Button, Chip, IconButton, Loading, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useMyExams } from "@/lib/exams.ts";
import { defaultFilters, useFeed, type FeedFilters } from "@/lib/feed.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { FeedShow, Level, PaperDetail } from "@/lib/types.ts";

const SHOWS: FeedShow[] = ["MIXED", "NEW", "MISTAKES", "PYQ", "SAVED"];
const LEVELS: Level[] = ["EASY", "MEDIUM", "HARD"];

/** Narrow the feed: exams, subject, topics (searchable), difficulty, and what to show. */
export default function FeedFilter() {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const exams = useMyExams();
  const saved = useFeed((s) => s.filters);
  const setFilters = useFeed((s) => s.setFilters);
  const [draft, setDraft] = useState<FeedFilters>(saved);
  const [search, setSearch] = useState("");
  const paperIds = draft.paperIds?.length ? draft.paperIds : exams.ids;
  const queries = useQueries({
    queries: paperIds.map((id) => ({
      queryKey: ["paper", id],
      queryFn: () => api<PaperDetail>(`/papers/${id}`),
    })),
  });
  const subjects = mergeSubjects(queries.flatMap((q) => (q.data ? [q.data] : [])));
  const subject = subjects.find((s) => s.id === draft.subjectId);
  const topics = (subject ? subject.topics : subjects.flatMap((s) => s.topics)).filter(
    (topic) =>
      !search.trim() ||
      `${topic.nameEn} ${topic.nameAs ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const patch = (p: Partial<FeedFilters>) => setDraft((d) => ({ ...d, ...p }));

  function togglePaper(id: string) {
    const current = draft.paperIds?.length ? draft.paperIds : exams.ids;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    patch({
      paperIds: next.length === 0 || next.length === exams.ids.length ? null : next,
      subjectId: null,
      topicIds: [],
    });
  }

  const label = (text: string) => (
    <Text variant="caption" weight="bold" color={c.textMuted} style={{ letterSpacing: 0.5 }}>
      {text.toUpperCase()}
    </Text>
  );

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.surface }}>
      <Row
        style={{
          paddingHorizontal: space[4],
          paddingVertical: space[2],
          justifyContent: "space-between",
        }}
      >
        <Text variant="title" weight="bold">
          {t("filterTitle")}
        </Text>
        <IconButton icon="close" label={t("close")} onPress={() => router.back()} />
      </Row>
      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[5] }}
        keyboardShouldPersistTaps="handled"
      >
        {exams.papers.length > 1 ? (
          <View style={{ gap: space[2] }}>
            {label(t("filterExam"))}
            <Row style={{ flexWrap: "wrap" }}>
              {exams.papers.map((paper) => (
                <Chip
                  key={paper.id}
                  label={paper.label}
                  selected={paperIds.includes(paper.id)}
                  onPress={() => togglePaper(paper.id)}
                />
              ))}
            </Row>
          </View>
        ) : null}

        <View style={{ gap: space[2] }}>
          {label(t("filterSubject"))}
          {queries.some((q) => q.isPending) ? <Loading /> : null}
          <Row style={{ flexWrap: "wrap" }}>
            <Chip
              label={t("filterAll")}
              selected={!draft.subjectId}
              onPress={() => patch({ subjectId: null, topicIds: [] })}
            />
            {subjects.map((s) => (
              <Chip
                key={s.id}
                label={pick(s)}
                selected={draft.subjectId === s.id}
                onPress={() => patch({ subjectId: s.id, topicIds: [] })}
              />
            ))}
          </Row>
        </View>

        <View style={{ gap: space[2] }}>
          <Row style={{ justifyContent: "space-between" }}>
            {label(t("filterTopics"))}
            {draft.topicIds.length ? (
              <Text variant="caption" color={c.textMuted}>
                {t("filterTopicsCount", { n: draft.topicIds.length })}
              </Text>
            ) : null}
          </Row>
          <Row
            style={{
              minHeight: 48,
              paddingHorizontal: space[3],
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: radius.md,
            }}
          >
            <Ionicons name="search" size={18} color={c.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={t("filterSearch")}
              placeholderTextColor={c.textMuted}
              accessibilityLabel={t("filterSearch")}
              style={{ flex: 1, color: c.text, fontSize: 15, minHeight: 44 }}
            />
          </Row>
          {topics.slice(0, 40).map((topic) => {
            const on = draft.topicIds.includes(topic.id);
            return (
              <Pressable
                key={topic.id}
                onPress={() =>
                  patch({
                    topicIds: on
                      ? draft.topicIds.filter((x) => x !== topic.id)
                      : [...draft.topicIds, topic.id].slice(-20),
                  })
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={{
                  minHeight: 48,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[3],
                  borderBottomWidth: 1,
                  borderBottomColor: c.surfaceMuted,
                }}
              >
                <Ionicons
                  name={on ? "checkbox" : "square-outline"}
                  size={22}
                  color={on ? c.accent : c.textMuted}
                />
                <Text style={{ flex: 1 }}>{pick(topic)}</Text>
                {topic.progress.state === "WEAK" ? <Chip label={t("weak")} tone="bad" /> : null}
                {topic.progress.state === "NOT_STARTED" ? (
                  <Text variant="caption" color={c.textMuted}>
                    {t("notStarted")}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={{ gap: space[2] }}>
          {label(t("filterDifficulty"))}
          <Row style={{ flexWrap: "wrap" }}>
            <Chip
              label={t("filterMixed")}
              selected={draft.levels.length === 0}
              onPress={() => patch({ levels: [] })}
            />
            {LEVELS.map((level) => (
              <Chip
                key={level}
                label={t(`level${level}` as Key)}
                selected={draft.levels.length === 1 && draft.levels[0] === level}
                onPress={() => patch({ levels: [level] })}
              />
            ))}
          </Row>
        </View>

        <View style={{ gap: space[2] }}>
          {label(t("filterShow"))}
          <Row style={{ flexWrap: "wrap" }}>
            {SHOWS.map((show) => (
              <Chip
                key={show}
                label={t(`show${show}` as Key)}
                selected={draft.show === show}
                onPress={() => patch({ show })}
              />
            ))}
          </Row>
        </View>
      </ScrollView>
      <Row style={{ padding: space[4], borderTopWidth: 1, borderTopColor: c.border }}>
        <Button
          title={t("filterReset")}
          variant="secondary"
          onPress={() => setDraft({ ...defaultFilters, paperIds: draft.paperIds })}
        />
        <Button
          title={t("filterApply")}
          style={{ flex: 1 }}
          onPress={() => {
            setFilters(draft);
            router.back();
          }}
        />
      </Row>
    </SafeAreaView>
  );
}
