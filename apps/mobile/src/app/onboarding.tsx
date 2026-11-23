import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button, Card, Chip, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { CatalogExam, Lang } from "@/lib/types.ts";

const GOALS = [10, 20, 30, 50];
type Step = "language" | "exam" | "place" | "goal";

interface Place {
  id: string;
  nameEn: string;
  nameAs: string | null;
}

/** About a minute: language, exam, (district), daily goal. Phone sign-in comes later. */
export default function Onboarding() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const update = useSettings((s) => s.update);
  const [step, setStep] = useState<Step>("language");
  const [paperId, setPaperId] = useState<string | null>(null);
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

  async function finish() {
    if (!paperId) return;
    setSaving(true);
    try {
      await api("/me/target-exams", {
        method: "PUT",
        body: { papers: [{ examPaperId: paperId, isPrimary: true }] },
      });
      const lang = useSettings.getState().appLanguage;
      await api("/me/profile", {
        method: "PUT",
        body: {
          appLanguage: lang.toUpperCase(),
          questionLanguage: lang.toUpperCase(),
          dailyGoalQuestions: goal,
          ...(districtId ? { locationId: districtId } : {}),
        },
      });
      update({ primaryPaperId: paperId, dailyGoal: goal, onboarded: true });
      router.replace("/(tabs)");
    } finally {
      setSaving(false);
    }
  }

  const header = (title: string, hint?: string) => (
    <View style={{ gap: space[1], marginTop: space[4] }}>
      <Text variant="title" weight="bold">
        {title}
      </Text>
      {hint ? <Text color={c.textMuted}>{hint}</Text> : null}
    </View>
  );

  if (step === "language") {
    const choose = (lang: Lang) => {
      update({ appLanguage: lang, questionLanguage: lang });
      setStep("exam");
    };
    return (
      <Screen>
        <View style={{ gap: space[2], marginTop: space[10] }}>
          <Ionicons name="book" size={40} color={c.accent} />
          <Text variant="display" weight="bold">
            {t("welcomeTitle")}
          </Text>
          <Text color={c.textMuted}>{t("welcomeBody")}</Text>
        </View>
        {header(t("chooseLanguage"))}
        <Card onPress={() => choose("as")} accessibilityLabel="অসমীয়া">
          <Text variant="heading" weight="semibold">
            অসমীয়া
          </Text>
          <Text color={c.textMuted}>প্ৰশ্ন আৰু এপ অসমীয়াত</Text>
        </Card>
        <Card onPress={() => choose("en")} accessibilityLabel="English">
          <Text variant="heading" weight="semibold">
            English
          </Text>
          <Text color={c.textMuted}>Questions and app in English</Text>
        </Card>
      </Screen>
    );
  }

  if (step === "exam") {
    return (
      <Screen>
        {header(t("chooseExam"), t("chooseExamHint"))}
        {catalog.isPending ? <Loading /> : null}
        {catalog.isError ? (
          <Message
            title={t("somethingWrong")}
            action={t("retry")}
            onAction={() => catalog.refetch()}
            icon="cloud-offline-outline"
          />
        ) : null}
        {catalog.data?.map((exam) => (
          <View key={exam.id} style={{ gap: space[2] }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {pick(exam)}
            </Text>
            {exam.papers.map((paper) => {
              const selected = paper.id === paperId;
              return (
                <Pressable
                  key={paper.id}
                  onPress={() => setPaperId(paper.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  style={{
                    minHeight: 56,
                    padding: space[4],
                    borderRadius: 12,
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? c.accent : c.border,
                    backgroundColor: c.surface,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space[3],
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="medium">
                      {paper.code === "WRITTEN" ? pick(exam) : pick(paper)}
                    </Text>
                    {!paper.ready ? (
                      <Text variant="caption" color={c.textMuted}>
                        {t("examNotReady")}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={selected ? "radio-button-on" : "radio-button-off"}
                    size={22}
                    color={selected ? c.accent : c.textMuted}
                  />
                </Pressable>
              );
            })}
          </View>
        ))}
        <Button
          title={t("next")}
          onPress={() => setStep(hasPlaces ? "place" : "goal")}
          disabled={!paperId}
        />
      </Screen>
    );
  }

  if (step === "place") {
    return (
      <Screen>
        {header("District / জিলা")}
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

  return (
    <Screen>
      {header(t("chooseGoal"), t("goalHint"))}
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
      <Button title={t("letsStart")} onPress={finish} loading={saving} />
    </Screen>
  );
}
