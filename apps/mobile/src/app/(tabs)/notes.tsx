import { Ionicons } from "@expo/vector-icons";
import { useQueries } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { AdBanner } from "@/components/ad-banner.tsx";
import { ExamSwitcher } from "@/components/exam-switcher.tsx";
import { FeatureIcon, type FeatureColor } from "@/components/feature-tile.tsx";
import { Rise } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ProBadge } from "@/components/pro-badge.tsx";
import { Sheet } from "@/components/sheet.tsx";
import {
  Button,
  Chip,
  Loading,
  Message,
  PressableScale,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { fileSize, openNote, useNote, type NoteItem, type NotesView } from "@/lib/notes.ts";
import { showPro } from "@/lib/pro.ts";
import { useTheme } from "@/lib/theme.tsx";

const COLORS: FeatureColor[] = [
  "teal",
  "indigo",
  "orange",
  "pink",
  "sky",
  "violet",
  "green",
  "rose",
];

/**
 * Notes (PDFs) for all the student's exams (a note shared by several shows once) or the one
 * chosen, grouped by subject. Opened ones stay on the phone.
 */
export default function NotesScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const exams = useCurrentExam();
  const paperIds = exams.scope.map((p) => p.id);
  const paperId = paperIds.join(",");
  const notes = useQueries({
    queries: paperIds.map((id) => ({
      queryKey: ["notes", id],
      queryFn: () => api<NotesView>(`/papers/${id}/notes`),
    })),
    combine: (results) => {
      const loaded = results.flatMap((r) => (r.data ? [r.data] : []));
      const seen = new Set<string>();
      const view: NotesView | undefined = loaded[0]
        ? {
            // The Basic subject choice is the student's, the same in every answer.
            ...loaded[0],
            notes: loaded.flatMap((v) => v.notes).filter((n) => !seen.has(n.id) && seen.add(n.id)),
          }
        : undefined;
      return {
        data: view,
        isPending: results.some((r) => r.isPending),
        isError: results.some((r) => r.isError),
        error: results.find((r) => r.error)?.error ?? null,
        refetch: () => Promise.all(results.map((r) => r.refetch())),
      };
    },
  });
  const view = notes.data;
  const [choice, setChoice] = useState<{ note: NoteItem; kind: "first" | "switch" } | null>(null);
  const [choosing, setChoosing] = useState(false);

  /**
   * Basic reads one subject's notes. The first note opened asks to make its subject the free
   * one; another subject's note offers a switch (after the wait) or Pro. Null: open it as usual.
   */
  function gate(note: NoteItem): (() => void) | null {
    if (!view?.oneSubject || !note.subject) return null;
    if (note.locked)
      return view.canSwitch
        ? () => setChoice({ note, kind: "switch" })
        : () => showPro("NOTES_SUBJECT", { switchAt: view.switchAt, canSwitch: false });
    if (!view.freeSubjectId) return () => setChoice({ note, kind: "first" });
    return null;
  }

  async function confirm() {
    if (!choice?.note.subject) return;
    setChoosing(true);
    try {
      await api("/notes/subject", {
        method: "PUT",
        body: { subjectId: choice.note.subject.id, switch: choice.kind === "switch" },
      });
      const note = choice.note;
      setChoice(null);
      await notes.refetch();
      await openNote(note, pick(note)).catch(() => undefined);
    } catch {
      setChoice(null);
    } finally {
      setChoosing(false);
    }
  }

  const groups = new Map<string, { name: string; items: NoteItem[] }>();
  for (const note of view?.notes ?? []) {
    const key = note.subject?.id ?? "general";
    const name = note.subject ? pick(note.subject) : t("notesGeneral");
    groups.set(key, { name, items: [...(groups.get(key)?.items ?? []), note] });
  }

  return (
    <Screen>
      <PageHeader title={t("tabNotes")} back={false} />
      <Rise index={0} style={{ gap: space[2] }}>
        <ExamSwitcher />
        <Text variant="caption" color={c.textMuted}>
          {t(exams.all ? "notesHintAll" : "notesHint")}
        </Text>
      </Rise>
      {exams.loading || (paperId && notes.isPending) ? <Loading /> : null}
      {!exams.loading && !paperId ? (
        <Message
          title={t("feedChooseExams")}
          action={t("change")}
          onAction={() => router.push("/my-exams")}
        />
      ) : null}
      {notes.isError ? (
        <Message
          icon={notes.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={notes.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => notes.refetch()}
        />
      ) : null}
      {view?.oneSubject ? (
        <Text variant="caption" color={c.textMuted}>
          {t("notesBasicHint")}
        </Text>
      ) : null}
      {view?.notes.length === 0 ? (
        <Message
          title={t(exams.all ? "notesEmptyAll" : "notesEmpty")}
          icon="document-text-outline"
        />
      ) : null}
      {[...groups.entries()].map(([key, group], g) => (
        <Rise key={`${paperId}-${key}`} index={g + 1} style={{ gap: space[2] }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Text variant="heading" weight="bold">
              {group.name}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {group.items.length === 1
                ? t("notesCountOne")
                : t("notesCount", { n: group.items.length })}
            </Text>
          </Row>
          {group.items.map((note) => (
            <NoteRow
              key={note.id}
              note={note}
              color={COLORS[g % COLORS.length]!}
              gate={gate(note)}
            />
          ))}
        </Rise>
      ))}
      <Sheet visible={choice !== null} onClose={() => setChoice(null)}>
        {choice?.note.subject ? (
          <>
            <Text variant="heading" weight="bold">
              {choice.kind === "first"
                ? t("notesChooseTitle", { subject: pick(choice.note.subject) })
                : t("notesSwitchTitle", { subject: pick(choice.note.subject) })}
            </Text>
            <Text color={c.textMuted}>
              {t(choice.kind === "first" ? "notesChooseText" : "notesSwitchText", {
                days: view?.switchAfterDays ?? 30,
              })}
            </Text>
            <Button
              title={choice.kind === "first" ? t("notesChooseOk") : t("notesSwitchOk")}
              loading={choosing}
              onPress={() => void confirm()}
            />
            <Button
              title={t("proSee")}
              icon="star"
              variant="secondary"
              onPress={() => {
                setChoice(null);
                router.push({ pathname: "/plans", params: { reason: "NOTES_SUBJECT" } });
              }}
            />
          </>
        ) : null}
      </Sheet>
      <AdBanner placement="LIST_BANNER" />
    </Screen>
  );
}

function NoteRow({
  note,
  color,
  gate,
}: {
  note: NoteItem;
  color: FeatureColor;
  /** Basic: what a tap does instead of opening (choose the subject, switch, or Pro). */
  gate: (() => void) | null;
}) {
  const { c, space, radius, shadow } = useTheme();
  const { t, pick } = useT();
  const title = pick(note);
  const state = useNote(note, title);
  return (
    <PressableScale
      onPress={() => (gate ? gate() : void state.open())}
      disabled={state.busy}
      haptics="light"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${state.saved ? t("notesOpen") : t("notesDownload")}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        padding: space[4],
        borderRadius: radius.card,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        boxShadow: shadow.sm,
        opacity: note.locked ? 0.75 : 1,
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <FeatureIcon icon="document-text" color={color} size={44} />
      <View style={{ flex: 1, gap: space[1] }}>
        <Text weight="semibold" numberOfLines={2}>
          {title}
        </Text>
        <Row style={{ gap: space[2], flexWrap: "wrap" }}>
          <Text variant="caption" color={c.textMuted}>
            {`PDF · ${fileSize(note.sizeBytes)}`}
          </Text>
          <Chip label={note.language === "as" ? t("notesInAs") : t("notesInEn")} />
          {state.saved ? (
            <Chip icon="checkmark-circle" label={t("notesSaved")} tone="good" />
          ) : null}
        </Row>
        {state.failed ? (
          <Text variant="caption" color={c.wrong}>
            {t("notesFailed")}
          </Text>
        ) : null}
      </View>
      {state.busy ? (
        <ActivityIndicator color={c.accent} />
      ) : note.locked ? (
        <ProBadge />
      ) : (
        <Ionicons
          name={state.saved ? "book-outline" : "cloud-download-outline"}
          size={26}
          color={c.accent}
        />
      )}
    </PressableScale>
  );
}
