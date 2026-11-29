import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { QuestionView } from "@/components/question-view.tsx";
import { Sheet } from "@/components/sheet.tsx";
import { Button, Chip, IconButton, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { clock } from "@/lib/format.ts";
import { checkpoint, submitMock, useMock, type MockState } from "@/lib/mock.ts";
import { clampScale, useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Question } from "@/lib/types.ts";

const CHECKPOINT_EVERY_MS = 30_000;

/**
 * The mock test, laid out like the real exam: no feedback until the end, a question palette,
 * mark for review, and a countdown held by the server. Answers are saved on the phone at once
 * and checkpointed to the server every half minute and whenever the app goes to the background.
 */
export default function MockScreen() {
  const { c, space, radius } = useTheme();
  const { t, lang, pick } = useT();
  const state = useMock((s) => s.current);
  const { select, clearAnswer, toggleMark, goTo, end } = useMock.getState();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(Date.now());
  const [palette, setPalette] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const shownAt = useRef(Date.now());
  const scroll = useRef<ScrollViewInstance>(null);
  const leaving = useRef(false);

  const remaining = state ? Date.parse(state.deadline) - (now + state.clockOffsetMs) : 0;

  async function submit(current: MockState) {
    if (leaving.current) return;
    leaving.current = true;
    setSubmitting(true);
    try {
      const result = await submitMock(current);
      end();
      await queryClient.invalidateQueries();
      router.replace({ pathname: "/mock-result", params: { attemptId: result.attemptId } });
    } catch {
      // Could not reach the server: the checkpoint is there, and the worker ends the attempt
      // with it when the time is up. The result shows on the Tests tab once it is in.
      end();
      router.replace({ pathname: "/(tabs)/study", params: { tab: "tests" } });
    }
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!state) return;
    const save = setInterval(
      () => checkpoint(useMock.getState().current ?? state),
      CHECKPOINT_EVERY_MS,
    );
    const sub = AppState.addEventListener("change", (next) => {
      const current = useMock.getState().current;
      if (next !== "active" && current) checkpoint(current);
    });
    return () => {
      clearInterval(save);
      sub.remove();
    };
  }, [state?.attemptId]);

  useEffect(() => {
    if (state && remaining <= 0) submit(state);
  }, [remaining <= 0]);

  useEffect(() => {
    if (!state && !leaving.current)
      router.replace({ pathname: "/(tabs)/study", params: { tab: "tests" } });
  }, [state]);

  const question = state?.questions[state.index];
  useEffect(() => {
    shownAt.current = Date.now();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [question?.id]);
  if (!state || !question) return null;

  const answer = state.answers[question.id];
  const section = state.sections.find((s) => s.id === question.sectionId);
  const sectionStart = state.questions.findIndex((q) => q.sectionId === question.sectionId);
  const statusLabel = {
    answered: "answered",
    notAnswered: "notAnswered",
    marked: "markedForReview",
    notVisited: "notVisited",
  } as const;
  const status = (id: string): keyof typeof statusLabel => {
    const a = state.answers[id];
    if (a?.marked) return "marked";
    if (a?.selected != null) return "answered";
    if (state.visited.includes(id)) return "notAnswered";
    return "notVisited";
  };
  const counts = state.questions.reduce(
    (n, q) => {
      const s = status(q.id);
      if (s === "answered") n.a += 1;
      else n.u += 1;
      if (s === "marked") n.m += 1;
      return n;
    },
    { a: 0, u: 0, m: 0 },
  );
  const timerColor = remaining < 60_000 ? c.wrong : remaining < 5 * 60_000 ? c.caution : c.text;
  const paletteColors = {
    answered: { bg: c.accent, fg: c.onAccent, border: c.accent },
    notAnswered: { bg: c.surface, fg: c.wrong, border: c.wrong },
    marked: { bg: c.cautionSurface, fg: c.caution, border: c.caution },
    notVisited: { bg: c.surfaceMuted, fg: c.textMuted, border: c.border },
  } as const;

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <View
        style={{
          paddingHorizontal: space[3],
          paddingTop: space[1],
          gap: space[1],
          borderBottomWidth: 1,
          borderBottomColor: c.border,
        }}
      >
        <Row>
          <View style={{ flex: 1 }}>
            <Text variant="caption" color={c.textMuted} numberOfLines={1}>
              {lang === "as" && state.titleAs ? state.titleAs : state.titleEn}
            </Text>
            <Text
              variant="heading"
              weight="bold"
              color={timerColor}
              accessibilityLabel={t("timeLeft", { t: clock(remaining) })}
            >
              {clock(remaining)}
            </Text>
          </View>
          <IconButton
            icon="remove"
            label={t("textSmaller")}
            onPress={() => settings.update({ fontScale: clampScale(settings.fontScale - 0.1) })}
          />
          <IconButton
            icon="add"
            label={t("textLarger")}
            onPress={() => settings.update({ fontScale: clampScale(settings.fontScale + 0.1) })}
          />
          <IconButton icon="grid-outline" label={t("palette")} onPress={() => setPalette(true)} />
        </Row>
        <Row style={{ paddingBottom: space[2] }}>
          {section ? (
            <Chip label={pick({ nameEn: section.titleEn, nameAs: section.titleAs })} />
          ) : null}
          <Text variant="label" weight="semibold" color={c.textMuted}>
            {t("questionOf", { n: state.index + 1, total: state.questions.length })}
          </Text>
          {section ? (
            <Text variant="caption" color={c.textMuted}>
              {`+${section.marksPerQuestion}${section.negativeMark ? ` / −${section.negativeMark}` : ""}`}
            </Text>
          ) : null}
        </Row>
      </View>

      <ScrollView
        ref={scroll}
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[8] }}
      >
        <QuestionView
          question={{ ...question, correctOption: question.correctOption ?? -1 } as Question}
          lang={settings.questionLanguage}
          bilingual={settings.showBilingual}
          selected={answer?.selected ?? null}
          revealed={false}
          onSelect={(index) => {
            select(question.id, index, Date.now() - shownAt.current);
            shownAt.current = Date.now();
          }}
        />
        <Row style={{ justifyContent: "space-between" }}>
          <Pressable
            onPress={() => toggleMark(question.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: Boolean(answer?.marked) }}
            style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: 48 }}
          >
            <Ionicons
              name={answer?.marked ? "bookmark" : "bookmark-outline"}
              size={22}
              color={answer?.marked ? c.caution : c.textMuted}
            />
            <Text color={c.textMuted}>{t("markForReview")}</Text>
          </Pressable>
          {answer?.selected != null ? (
            <Button
              title={t("clearAnswer")}
              variant="ghost"
              onPress={() => clearAnswer(question.id)}
            />
          ) : null}
        </Row>
        <Text variant="caption" color={c.textMuted}>
          {t("questionOf", {
            n: state.index - sectionStart + 1,
            total: section?.questionCount ?? 0,
          })}
        </Text>
      </ScrollView>

      <Row
        style={{
          padding: space[3],
          gap: space[3],
          borderTopWidth: 1,
          borderTopColor: c.border,
          backgroundColor: c.surface,
        }}
      >
        <Button
          title={t("previous")}
          variant="secondary"
          icon="chevron-back"
          onPress={() => goTo(state.index - 1)}
          disabled={state.index === 0}
          style={{ flex: 1 }}
        />
        {state.index === state.questions.length - 1 ? (
          <Button
            title={t("submitTest")}
            icon="checkmark-done"
            onPress={() => setConfirm(true)}
            style={{ flex: 1 }}
          />
        ) : (
          <Button title={t("next")} onPress={() => goTo(state.index + 1)} style={{ flex: 1 }} />
        )}
      </Row>

      <Sheet visible={palette} onClose={() => setPalette(false)}>
        <Text variant="heading" weight="semibold">
          {t("palette")}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {(["answered", "notAnswered", "marked", "notVisited"] as const).map((key) => (
            <Row key={key}>
              <View
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: 4,
                  backgroundColor: paletteColors[key].bg,
                  borderWidth: 1,
                  borderColor: paletteColors[key].border,
                }}
              />
              <Text variant="caption" color={c.textMuted}>
                {t(statusLabel[key])}
              </Text>
            </Row>
          ))}
        </Row>
        <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: space[3] }}>
          {state.sections.map((s) => (
            <View key={s.id} style={{ gap: space[2] }}>
              <Text variant="label" weight="semibold">
                {pick({ nameEn: s.titleEn, nameAs: s.titleAs })}
              </Text>
              <Row style={{ flexWrap: "wrap" }}>
                {state.questions.map((q, i) =>
                  q.sectionId !== s.id ? null : (
                    <Pressable
                      key={q.id}
                      onPress={() => {
                        goTo(i);
                        setPalette(false);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${i + 1}: ${t(statusLabel[status(q.id)])}`}
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: radius.sm,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: paletteColors[status(q.id)].bg,
                        borderWidth: i === state.index ? 3 : 1,
                        borderColor:
                          i === state.index ? c.text : paletteColors[status(q.id)].border,
                      }}
                    >
                      <Text
                        variant="label"
                        weight="semibold"
                        color={paletteColors[status(q.id)].fg}
                      >
                        {String(i + 1)}
                      </Text>
                    </Pressable>
                  ),
                )}
              </Row>
            </View>
          ))}
        </ScrollView>
        <Button
          title={t("submitTest")}
          onPress={() => {
            setPalette(false);
            setConfirm(true);
          }}
        />
      </Sheet>

      <Sheet visible={confirm || submitting} onClose={() => !submitting && setConfirm(false)}>
        <Text variant="heading" weight="semibold">
          {remaining <= 0 ? t("timeUp") : t("submitConfirm")}
        </Text>
        <Text color={c.textMuted}>{t("submitSummary", counts)}</Text>
        <Button
          title={submitting ? t("submitting") : t("submitTest")}
          loading={submitting}
          onPress={() => submit(state)}
        />
        {!submitting ? (
          <Button title={t("keepGoing")} variant="ghost" onPress={() => setConfirm(false)} />
        ) : null}
      </Sheet>
    </SafeAreaView>
  );
}
