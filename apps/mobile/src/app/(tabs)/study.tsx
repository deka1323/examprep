import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { ExamChips } from "@/components/exam-chips.tsx";
import { PracticePane } from "@/components/study/practice-pane.tsx";
import { TestsPane } from "@/components/study/tests-pane.tsx";
import { Loading, Message, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useMyExams } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";

/** Practice and mock tests in one tab, for all the student's exams or one of them. */
export default function StudyScreen() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const exams = useMyExams();
  const params = useLocalSearchParams<{ tab?: "practice" | "tests" }>();
  const [tab, setTab] = useState<"practice" | "tests">(params.tab ?? "practice");
  useEffect(() => {
    if (params.tab) setTab(params.tab);
  }, [params.tab]);
  const [paperId, setPaperId] = useState<string | null>(null);
  const scoped = paperId && exams.ids.includes(paperId) ? [paperId] : exams.ids;
  const labels = Object.fromEntries(exams.papers.map((p) => [p.id, p.label]));

  const segment = (key: "practice" | "tests", label: string) => {
    const on = tab === key;
    return (
      <Pressable
        onPress={() => setTab(key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        style={{
          flex: 1,
          minHeight: 44,
          borderRadius: radius.md - 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: on ? c.surface : "transparent",
        }}
      >
        <Text weight={on ? "bold" : "medium"} color={on ? c.text : c.textMuted}>
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <Screen>
      <Text variant="title" weight="bold" style={{ marginTop: space[2] }}>
        {t("tabStudy")}
      </Text>
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          gap: space[1],
          padding: space[1],
          borderRadius: radius.md,
          backgroundColor: c.surfaceMuted,
        }}
      >
        {segment("practice", t("studyPractice"))}
        {segment("tests", t("studyTests"))}
      </View>
      <ExamChips
        papers={exams.papers}
        value={paperId}
        onChange={setPaperId}
        allLabel={t("studyAllExams")}
      />
      {exams.loading ? <Loading /> : null}
      {!exams.loading && exams.ids.length === 0 ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {scoped.length ? (
        tab === "practice" ? (
          <PracticePane paperIds={scoped} />
        ) : (
          <TestsPane paperIds={scoped} labels={labels} />
        )
      ) : null}
    </Screen>
  );
}
