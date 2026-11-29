import { Ionicons } from "@expo/vector-icons";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button, Card, Chip, IconButton, Loading, Message, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { paperLabel, useMyExams } from "@/lib/exams.ts";
import { useFeed } from "@/lib/feed.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { CatalogExam, PaperDetail } from "@/lib/types.ts";

const MAX = 5;

/** Share of the chosen papers' topics that more than one of them includes. */
function sharedShare(papers: PaperDetail[]): number | null {
  if (papers.length < 2) return null;
  const count = new Map<string, number>();
  for (const paper of papers)
    for (const subject of paper.syllabus?.subjects ?? [])
      for (const topic of subject.topics) count.set(topic.id, (count.get(topic.id) ?? 0) + 1);
  if (count.size === 0) return null;
  const shared = [...count.values()].filter((n) => n > 1).length;
  return Math.round((shared / count.size) * 100);
}

/** Choose up to five exams (one main); the whole app then covers all of them. */
export default function MyExams() {
  const { c, space, radius } = useTheme();
  const { t, lang } = useT();
  const queryClient = useQueryClient();
  const mine = useMyExams();
  const updateSettings = useSettings((s) => s.update);
  const setFilters = useFeed((s) => s.setFilters);
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogExam[]>("/catalog"),
  });
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [primary, setPrimary] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tooMany, setTooMany] = useState(false);

  useEffect(() => {
    if (chosen === null && !mine.loading) {
      setChosen(mine.ids);
      setPrimary(mine.papers.find((p) => p.isPrimary)?.id ?? mine.ids[0] ?? null);
    }
  }, [chosen, mine.loading, mine.ids, mine.papers]);

  const ids = chosen ?? [];
  const details = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["paper", id],
      queryFn: () => api<PaperDetail>(`/papers/${id}`),
    })),
  });
  const shared = sharedShare(details.flatMap((q) => (q.data ? [q.data] : [])));

  function toggle(id: string) {
    setTooMany(false);
    if (ids.includes(id)) {
      const next = ids.filter((x) => x !== id);
      setChosen(next);
      if (primary === id) setPrimary(next[0] ?? null);
    } else if (ids.length >= MAX) setTooMany(true);
    else {
      setChosen([...ids, id]);
      if (!primary) setPrimary(id);
    }
  }

  async function save() {
    if (!ids.length || !primary) return;
    setSaving(true);
    try {
      await api("/me/target-exams", {
        method: "PUT",
        body: { papers: ids.map((id) => ({ examPaperId: id, isPrimary: id === primary })) },
      });
      updateSettings({ primaryPaperId: primary });
      setFilters({ paperIds: null, subjectId: null, topicIds: [] });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["me"] }),
        queryClient.invalidateQueries({ queryKey: ["home"] }),
        queryClient.invalidateQueries({ queryKey: ["feed"] }),
        queryClient.invalidateQueries({ queryKey: ["fitness"] }),
      ]);
      router.back();
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <Row style={{ paddingHorizontal: space[2], paddingVertical: space[1] }}>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="heading" weight="bold">
          {t("myExamsTitle")}
        </Text>
      </Row>
      <ScrollView contentContainerStyle={{ padding: space[4], gap: space[3] }}>
        <Text color={c.textMuted}>{t("myExamsHint")}</Text>
        {shared !== null ? (
          <Card style={{ backgroundColor: c.surfaceMuted, borderColor: c.surfaceMuted }}>
            <Row style={{ alignItems: "flex-start" }}>
              <Ionicons name="git-merge-outline" size={20} color={c.accent} />
              <Text variant="caption" style={{ flex: 1 }}>
                {t("myExamsShared", { pct: shared })}
              </Text>
            </Row>
          </Card>
        ) : null}
        {catalog.isPending || chosen === null ? <Loading /> : null}
        {catalog.isError ? (
          <Message
            title={t("somethingWrong")}
            action={t("retry")}
            onAction={() => catalog.refetch()}
          />
        ) : null}
        {(catalog.data ?? []).flatMap((exam) =>
          exam.papers.map((paper) => {
            const on = ids.includes(paper.id);
            const isMain = primary === paper.id;
            return (
              <Pressable
                key={paper.id}
                onPress={() => toggle(paper.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                style={{
                  flexDirection: "row",
                  gap: space[3],
                  padding: space[4],
                  borderRadius: radius.card,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? c.accent : c.border,
                  backgroundColor: c.surface,
                }}
              >
                <Ionicons
                  name={on ? "checkbox" : "square-outline"}
                  size={24}
                  color={on ? c.accent : c.textMuted}
                />
                <View style={{ flex: 1, gap: space[1] }}>
                  <Text weight="bold">{paperLabel(exam, paper, lang, exam.papers.length)}</Text>
                  <Row style={{ flexWrap: "wrap" }}>
                    {paper.hasPhysicalTest ? <Chip label={t("myExamsPet")} tone="good" /> : null}
                    {!paper.ready ? <Chip label={t("myExamsNotReady")} /> : null}
                    {on ? (
                      isMain ? (
                        <Chip label={t("myExamsMain")} tone="accent" />
                      ) : (
                        <Chip label={t("myExamsMakeMain")} onPress={() => setPrimary(paper.id)} />
                      )
                    ) : null}
                  </Row>
                </View>
              </Pressable>
            );
          }),
        )}
        {tooMany ? (
          <Text variant="caption" color={c.caution}>
            {t("myExamsMax")}
          </Text>
        ) : null}
      </ScrollView>
      <View
        style={{
          padding: space[4],
          borderTopWidth: 1,
          borderTopColor: c.border,
          backgroundColor: c.surface,
        }}
      >
        <Button
          title={t("myExamsSave", { n: ids.length })}
          onPress={save}
          loading={saving}
          disabled={ids.length === 0}
        />
      </View>
    </SafeAreaView>
  );
}
