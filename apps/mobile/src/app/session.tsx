import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { QuestionView } from "@/components/question-view.tsx";
import { Sheet } from "@/components/sheet.tsx";
import { Button, IconButton, ProgressBar, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { submitAttempt } from "@/lib/outbox.ts";
import { useResult } from "@/lib/result.ts";
import { toAttempt, useSession } from "@/lib/session.ts";
import { clampScale, useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";

const REASONS = [
  "WRONG_ANSWER",
  "WRONG_EXPLANATION",
  "TYPO",
  "UNCLEAR",
  "TRANSLATION",
  "OUTDATED",
  "OTHER",
] as const;

/**
 * The question screen. Nothing competes with the question: no ads, no animation. Navigation
 * sits at the bottom in thumb reach; language and text size are one tap away.
 */
export default function SessionScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const session = useSession((s) => s.current);
  const { answer, toggleGuess, goTo, clear, markBookmarked } = useSession.getState();
  const settings = useSettings();
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const shownAt = useRef(Date.now());
  const leaving = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const question = session?.questions[session.index];
  useEffect(() => {
    shownAt.current = Date.now();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [question?.id]);

  useEffect(() => {
    if (!session && !leaving.current) router.replace("/(tabs)");
  }, [session]);
  if (!session || !question) return null;

  const current = session.answers[question.id];
  const selected = current?.selected ?? null;
  const revealed = selected !== null;
  const isLast = session.index === session.questions.length - 1;
  const lang = settings.questionLanguage;

  async function finish() {
    if (!session) return;
    leaving.current = true;
    const answeredAny = Object.values(session.answers).some((a) => a.selected !== null);
    if (!answeredAny) {
      // Closed before answering anything: nothing to record.
      clear();
      router.replace("/(tabs)");
      return;
    }
    setFinishing(true);
    const attempt = toAttempt(session, settings.appLanguage === "as" ? "AS" : "EN");
    // Null when it couldn't be sent: kept in the outbox, and the result screen says so.
    const summary = await submitAttempt(attempt).catch(() => null);
    useResult.getState().set(session, summary);
    clear();
    router.replace("/result");
  }

  function choose(index: number) {
    if (revealed || !question) return;
    answer(question.id, index, Date.now() - shownAt.current);
    if (Platform.OS !== "web") {
      Haptics.notificationAsync(
        index === question.correctOption
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Warning,
      ).catch(() => undefined);
    }
  }

  async function toggleBookmark() {
    if (!question) return;
    const next = !question.bookmarked;
    markBookmarked(question.id, next);
    api(`/questions/${question.id}/state`, { method: "PUT", body: { bookmarked: next } }).catch(
      () => markBookmarked(question.id, !next),
    );
  }

  async function report(reason: (typeof REASONS)[number]) {
    if (!question) return;
    setReporting(false);
    await api(`/questions/${question.id}/report`, {
      method: "POST",
      body: { reason, language: lang === "as" ? "AS" : "EN" },
    }).catch(() => undefined);
    setReported(question.id);
  }

  const languageLabel = settings.showBilingual ? t("both") : lang === "as" ? "অ" : "EN";

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <View style={{ paddingHorizontal: space[2], paddingTop: space[1], gap: space[1] }}>
        <Row>
          <IconButton icon="close" label={t("close")} onPress={() => setConfirmEnd(true)} />
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {t("questionOf", { n: session.index + 1, total: session.questions.length })}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              // Assamese → English → both → Assamese
              if (settings.showBilingual)
                settings.update({ showBilingual: false, questionLanguage: "as" });
              else if (lang === "as") settings.update({ questionLanguage: "en" });
              else settings.update({ showBilingual: true, questionLanguage: "as" });
            }}
            accessibilityRole="button"
            accessibilityLabel={t("language")}
            style={{ minWidth: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="label" weight="bold" color={c.accent}>
              {languageLabel}
            </Text>
          </Pressable>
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
        </Row>
        <View style={{ paddingHorizontal: space[2] }}>
          <ProgressBar value={(session.index + 1) / session.questions.length} />
          {session.offline && session.index === 0 ? (
            <Text variant="caption" color={c.caution} style={{ marginTop: space[1] }}>
              {t("offlineSet")}
            </Text>
          ) : null}
        </View>
      </View>

      <ScrollView
        ref={scroll}
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[8] }}
      >
        <QuestionView
          question={question}
          lang={lang}
          bilingual={settings.showBilingual}
          selected={selected}
          revealed={revealed}
          onSelect={choose}
        />
        <Row style={{ justifyContent: "space-between" }}>
          <Pressable
            onPress={() => toggleGuess(question.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: Boolean(current?.guessed) }}
            style={{ flexDirection: "row", alignItems: "center", gap: space[2], minHeight: 48 }}
          >
            <Ionicons
              name={current?.guessed ? "checkbox" : "square-outline"}
              size={22}
              color={current?.guessed ? c.accent : c.textMuted}
            />
            <Text color={c.textMuted}>{t("guessed")}</Text>
          </Pressable>
          <Row>
            <IconButton
              icon={question.bookmarked ? "bookmark" : "bookmark-outline"}
              label={question.bookmarked ? t("bookmarked") : t("bookmark")}
              active={question.bookmarked}
              onPress={toggleBookmark}
            />
            <IconButton
              icon={reported === question.id ? "flag" : "flag-outline"}
              label={t("report")}
              onPress={() => setReporting(true)}
            />
          </Row>
        </Row>
        {reported === question.id ? (
          <Text variant="caption" color={c.textMuted}>
            {t("reportSent")}
          </Text>
        ) : null}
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
          onPress={() => goTo(session.index - 1)}
          disabled={session.index === 0}
          style={{ flex: 1 }}
        />
        {isLast ? (
          <Button
            title={t("finish")}
            icon="checkmark-done"
            onPress={finish}
            loading={finishing}
            style={{ flex: 1 }}
          />
        ) : (
          <Button
            title={revealed ? t("next") : t("skip")}
            variant={revealed ? "primary" : "secondary"}
            onPress={() => goTo(session.index + 1)}
            style={{ flex: 1 }}
          />
        )}
      </Row>

      <Sheet visible={confirmEnd} onClose={() => setConfirmEnd(false)}>
        <Text variant="heading" weight="semibold">
          {t("endSession")}
        </Text>
        <Text color={c.textMuted}>{t("endSessionBody")}</Text>
        <Button
          title={t("end")}
          variant="secondary"
          onPress={() => {
            setConfirmEnd(false);
            finish();
          }}
        />
        <Button title={t("keepGoing")} onPress={() => setConfirmEnd(false)} />
      </Sheet>

      <Sheet visible={reporting} onClose={() => setReporting(false)}>
        <Text variant="heading" weight="semibold">
          {t("report")}
        </Text>
        {REASONS.map((reason) => (
          <Button
            key={reason}
            title={t(`reason${reason}` as Key)}
            variant="secondary"
            onPress={() => report(reason)}
          />
        ))}
      </Sheet>
    </SafeAreaView>
  );
}
