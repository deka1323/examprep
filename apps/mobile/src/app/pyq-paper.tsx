import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { textsFor } from "@/components/question-view.tsx";
import { RichText } from "@/components/rich-text.tsx";
import { Button, Loading, Message, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { openPdf } from "@/lib/notes.ts";
import { useSettings } from "@/lib/settings.ts";
import { startPyq } from "@/lib/start.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Lang, PyqPaper, PyqPaperQuestion } from "@/lib/types.ts";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/**
 * One previous year's paper, to read from start to end like the printed one: questions and
 * options, no answers (the server does not send them). "Practise this paper" starts it as a
 * practice set.
 */
export default function PyqPaperScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const params = useLocalSearchParams<{ paperId: string; year: string; label?: string }>();
  const settings = useSettings();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [pdfProblem, setPdfProblem] = useState(false);
  const title = params.label ? `${params.label} · ${params.year}` : params.year;
  const paper = useQuery({
    queryKey: ["pyq", params.paperId, params.year],
    queryFn: () => api<PyqPaper>(`/papers/${params.paperId}/pyq/${params.year}/paper`),
  });

  async function practise() {
    setStarting(true);
    setProblem(null);
    try {
      const ok = await startPyq(params.paperId, Number(params.year), title);
      if (!ok) setProblem(t("practiceNone"));
    } catch (error) {
      setProblem(error instanceof Offline ? t("offline") : t("somethingWrong"));
    } finally {
      setStarting(false);
    }
  }

  async function openPaper(file: (typeof pdfs)[number], name: string) {
    setOpening(file.id);
    setPdfProblem(false);
    try {
      await openPdf({ ...file, path: `/pyq-files/${file.id}` }, name);
    } catch {
      setPdfProblem(true);
    } finally {
      setOpening(null);
    }
  }

  const questions = paper.data?.questions ?? [];
  const pdfs = paper.data?.officialFiles ?? [];
  const shown = settings.showBilingual ? "both" : settings.questionLanguage;

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <FlatList
        data={questions}
        keyExtractor={(q) => q.id}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: space[4], paddingBottom: space[8] }}
        initialNumToRender={8}
        ListHeaderComponent={
          <View style={{ gap: space[4], paddingBottom: space[4] }}>
            <PageHeader
              title={title}
              subtitle={questions.length ? t("pyqQuestions", { n: questions.length }) : undefined}
            />
            {questions.length ? (
              <Segmented<Lang | "both">
                options={[
                  { value: "en", label: "English" },
                  { value: "as", label: "অসমীয়া" },
                  { value: "both", label: t("both") },
                ]}
                value={shown}
                onChange={(value) =>
                  settings.update(
                    value === "both"
                      ? { showBilingual: true }
                      : { showBilingual: false, questionLanguage: value },
                  )
                }
              />
            ) : null}
            {pdfs.map((file, i) => {
              const name =
                pdfs.length > 1 ? `${t("pyqOfficialPdf")} ${i + 1}` : t("pyqOfficialPdf");
              return (
                <Button
                  key={file.id}
                  variant="secondary"
                  icon="document-text-outline"
                  title={name}
                  loading={opening === file.id}
                  onPress={() => void openPaper(file, `${title} · ${name}`)}
                />
              );
            })}
            {pdfProblem ? <Text color={c.caution}>{t("pyqPdfFailed")}</Text> : null}
          </View>
        }
        ListEmptyComponent={
          paper.isPending ? (
            <Loading />
          ) : (
            <Message
              icon={
                paper.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"
              }
              title={paper.error instanceof Offline ? t("offline") : t("somethingWrong")}
              action={t("retry")}
              onAction={() => paper.refetch()}
            />
          )
        }
        renderItem={({ item, index }) => (
          <PaperQuestion
            question={item}
            position={index + 1}
            lang={settings.questionLanguage}
            bilingual={settings.showBilingual}
          />
        )}
      />
      {questions.length ? (
        <View
          style={{
            padding: space[4],
            gap: space[2],
            borderTopWidth: 1,
            borderTopColor: c.border,
            backgroundColor: c.surface,
          }}
        >
          {problem ? (
            <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
              {problem}
            </Text>
          ) : null}
          <Button
            icon="play"
            title={t("pyqPractisePaper")}
            loading={starting}
            onPress={() => void practise()}
          />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/** A question as printed: its number, the stem, and the lettered options. Nothing to tap. */
function PaperQuestion({
  question,
  position,
  lang,
  bilingual,
}: {
  question: PyqPaperQuestion;
  position: number;
  lang: Lang;
  bilingual: boolean;
}) {
  const { c, space } = useTheme();
  const texts = textsFor(question, lang, bilingual);
  return (
    <View
      style={{
        flexDirection: "row",
        gap: space[2],
        paddingVertical: space[4],
        borderTopWidth: 1,
        borderTopColor: c.border,
      }}
    >
      <Text variant="questionStem" weight="bold" style={{ minWidth: 30 }}>
        {`${position}.`}
      </Text>
      <View style={{ flex: 1, gap: space[3] }}>
        {texts.map((text, which) => (
          <RichText
            key={which}
            text={text.stem}
            variant="questionStem"
            weight="medium"
            color={which > 0 ? c.textMuted : undefined}
            math={text.math}
          />
        ))}
        <View style={{ gap: space[2] }}>
          {(texts[0]?.options ?? []).map((_, i) => (
            <View key={i} style={{ flexDirection: "row", gap: space[2] }}>
              <Text variant="option" color={c.textMuted}>{`(${LETTERS[i] ?? ""})`}</Text>
              <View style={{ flex: 1 }}>
                {texts.map((text, which) => (
                  <RichText
                    key={which}
                    text={text.options[i] ?? ""}
                    variant="option"
                    color={which > 0 ? c.textMuted : undefined}
                    math={text.math}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
