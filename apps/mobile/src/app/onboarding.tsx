import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { GoalScene } from "@/components/illustration.tsx";
import { Rise } from "@/components/motion.tsx";
import {
  Button,
  Chip,
  HeroCard,
  Loading,
  Message,
  PressableScale,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { CatalogExam, Lang } from "@/lib/types.ts";

const GOALS = [10, 20, 30, 50];
const MAX_EXAMS = 5;
type Step = "welcome" | "exam" | "place" | "goal";

interface Place {
  id: string;
  nameEn: string;
  nameAs: string | null;
}

/**
 * About a minute: welcome, exams (one or more), (district), questions' language and daily goal.
 * The app itself stays in English (Settings can change it); phone sign-in comes later.
 */
export default function Onboarding() {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const update = useSettings((s) => s.update);
  const questionLanguage = useSettings((s) => s.questionLanguage);
  const [step, setStep] = useState<Step>("welcome");
  const [paperIds, setPaperIds] = useState<string[]>([]);
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [goal, setGoal] = useState(30);
  const [saving, setSaving] = useState(false);

  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogExam[]>("/catalog"),
  });
  const districts = useQuery({
    queryKey: ["locations", "root"],
    queryFn: () => api<Place[]>("/locations"),
  });
  const hasPlaces = (districts.data?.length ?? 0) > 0;

  function toggle(id: string) {
    setPaperIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= MAX_EXAMS ? ids : [...ids, id],
    );
  }

  async function finish() {
    const primary = paperIds[0];
    if (!primary) return;
    setSaving(true);
    try {
      await api("/me/target-exams", {
        method: "PUT",
        body: { papers: paperIds.map((id) => ({ examPaperId: id, isPrimary: id === primary })) },
      });
      await api("/me/profile", {
        method: "PUT",
        body: {
          appLanguage: "EN",
          questionLanguage: useSettings.getState().questionLanguage.toUpperCase(),
          dailyGoalQuestions: goal,
          ...(districtId ? { locationId: districtId } : {}),
        },
      });
      update({
        appLanguage: "en",
        primaryPaperId: primary,
        currentPaperId: primary,
        dailyGoal: goal,
        onboarded: true,
      });
      router.replace("/(tabs)");
    } finally {
      setSaving(false);
    }
  }

  const header = (title: string, hint?: string) => (
    <Rise index={0} style={{ gap: space[1], marginTop: space[4] }}>
      <Text variant="title" weight="bold">
        {title}
      </Text>
      {hint ? <Text color={c.textMuted}>{hint}</Text> : null}
    </Rise>
  );

  if (step === "welcome") {
    return (
      <Screen edges={["top", "bottom"]}>
        <Rise index={0}>
          <HeroCard
            style={{ alignItems: "center", paddingVertical: space[8], marginTop: space[6] }}
          >
            <GoalScene size={180} />
          </HeroCard>
        </Rise>
        <Rise index={1} style={{ gap: space[2], marginTop: space[4] }}>
          <Text variant="display" weight="bold">
            {t("onbWelcomeTitle")}
          </Text>
          <Text color={c.textMuted}>{t("onbWelcomeBody")}</Text>
        </Rise>
        <Rise index={2}>
          <Button title={t("onbGetStarted")} icon="arrow-forward" onPress={() => setStep("exam")} />
        </Rise>
      </Screen>
    );
  }

  if (step === "exam") {
    return (
      <Screen edges={["top", "bottom"]}>
        {header(t("onbExamsTitle"), t("onbExamsHint"))}
        {catalog.isPending ? <Loading /> : null}
        {catalog.isError ? (
          <Message
            title={t("somethingWrong")}
            action={t("retry")}
            onAction={() => catalog.refetch()}
            icon="cloud-offline-outline"
          />
        ) : null}
        {catalog.data?.map((exam, i) => (
          <Rise key={exam.id} index={i + 1} style={{ gap: space[2] }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {pick(exam)}
            </Text>
            {exam.papers.map((paper) => {
              const order = paperIds.indexOf(paper.id);
              const selected = order >= 0;
              return (
                <PressableScale
                  key={paper.id}
                  onPress={() => toggle(paper.id)}
                  haptics="selection"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  style={{
                    minHeight: 58,
                    padding: space[4],
                    borderRadius: radius.lg,
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? c.accent : c.border,
                    backgroundColor: selected ? c.accentSoft : c.surface,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space[3],
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="semibold">
                      {paper.code === "WRITTEN" ? pick(exam) : pick(paper)}
                    </Text>
                    {!paper.ready ? (
                      <Text variant="caption" color={c.textMuted}>
                        {t("examNotReady")}
                      </Text>
                    ) : null}
                  </View>
                  {order === 0 ? (
                    <View style={{ alignSelf: "center" }}>
                      <Chip label={t("examMain")} tone="highlight" />
                    </View>
                  ) : null}
                  <Ionicons
                    name={selected ? "checkbox" : "square-outline"}
                    size={24}
                    color={selected ? c.accent : c.textMuted}
                  />
                </PressableScale>
              );
            })}
          </Rise>
        ))}
        <Button
          title={t("next")}
          onPress={() => setStep(hasPlaces ? "place" : "goal")}
          disabled={paperIds.length === 0}
        />
      </Screen>
    );
  }

  if (step === "place") {
    return (
      <Screen edges={["top", "bottom"]}>
        {header("District")}
        <Rise index={1}>
          <Row style={{ flexWrap: "wrap" }}>
            {districts.data?.map((d) => (
              <Chip
                key={d.id}
                label={pick(d)}
                selected={d.id === districtId}
                onPress={() => setDistrictId(d.id)}
              />
            ))}
          </Row>
        </Rise>
        <Button title={t("next")} onPress={() => setStep("goal")} />
        <Button
          title={t("skip")}
          variant="ghost"
          onPress={() => {
            setDistrictId(null);
            setStep("goal");
          }}
        />
      </Screen>
    );
  }

  const languages: Array<{ lang: Lang; title: string; sample: string }> = [
    { lang: "en", title: "English", sample: "Which river is called the lifeline of Assam?" },
    { lang: "as", title: "অসমীয়া", sample: "কোনখন নদীক অসমৰ জীৱনৰেখা বুলি কোৱা হয়?" },
  ];
  return (
    <Screen edges={["top", "bottom"]}>
      {header(t("onbQuestionsTitle"), t("onbQuestionsHint"))}
      <Rise index={1} style={{ gap: space[2] }}>
        {languages.map((option) => {
          const on = questionLanguage === option.lang;
          return (
            <PressableScale
              key={option.lang}
              onPress={() => update({ questionLanguage: option.lang })}
              haptics="selection"
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={{
                padding: space[4],
                gap: space[1],
                borderRadius: radius.lg,
                borderWidth: on ? 2 : 1,
                borderColor: on ? c.accent : c.border,
                backgroundColor: on ? c.accentSoft : c.surface,
              }}
            >
              <Row style={{ justifyContent: "space-between" }}>
                <Text variant="heading" weight="bold">
                  {option.title}
                </Text>
                <Ionicons
                  name={on ? "radio-button-on" : "radio-button-off"}
                  size={22}
                  color={on ? c.accent : c.textMuted}
                />
              </Row>
              <Text color={c.textMuted}>{option.sample}</Text>
            </PressableScale>
          );
        })}
      </Rise>
      <Rise index={2} style={{ gap: space[2], marginTop: space[2] }}>
        <Text variant="heading" weight="bold">
          {t("onbGoalTitle")}
        </Text>
        <Text color={c.textMuted}>{t("goalHint")}</Text>
        <Row style={{ flexWrap: "wrap" }}>
          {GOALS.map((n) => (
            <Chip
              key={n}
              label={t("goalQuestions", { n })}
              selected={goal === n}
              onPress={() => setGoal(n)}
            />
          ))}
        </Row>
      </Rise>
      <Button title={t("letsStart")} icon="rocket" onPress={finish} loading={saving} />
    </Screen>
  );
}
