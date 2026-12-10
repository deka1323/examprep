import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useT } from "@/i18n/index.ts";
import { useCurrentExam } from "@/lib/exams.ts";
import { useTheme } from "@/lib/theme.tsx";

import { Sheet } from "./sheet.tsx";
import { Button, Chip, PressableScale, Text } from "./ui.tsx";

/**
 * The exam the app is showing, as a pill; a tap opens the student's exams to switch. With one
 * exam it is a plain label (nothing to choose).
 */
export function ExamSwitcher({ tone = "surface" }: { tone?: "surface" | "hero" }) {
  const { c, radius, space, onHero } = useTheme();
  const { t } = useT();
  const exams = useCurrentExam();
  const [open, setOpen] = useState(false);
  if (!exams.current) return null;
  const several = exams.papers.length > 1;
  const fg = tone === "hero" ? onHero : c.onAccentSoft;
  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        haptics="selection"
        accessibilityRole="button"
        accessibilityLabel={`${t("examSwitchTitle")}: ${exams.current.label}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: 6,
          maxWidth: "100%",
          minHeight: 36,
          paddingHorizontal: space[3],
          borderRadius: radius.pill,
          backgroundColor: tone === "hero" ? "rgba(255,255,255,0.2)" : c.accentSoft,
        }}
      >
        <Ionicons name="school" size={15} color={fg} />
        <Text variant="label" weight="bold" color={fg} numberOfLines={1} style={{ flexShrink: 1 }}>
          {exams.current.label}
        </Text>
        <Ionicons name={several ? "chevron-down" : "swap-horizontal"} size={15} color={fg} />
      </PressableScale>
      <Sheet visible={open} onClose={() => setOpen(false)}>
        <Text variant="heading" weight="bold">
          {t("examSwitchTitle")}
        </Text>
        <Text variant="caption" color={c.textMuted}>
          {t("examSwitchHint")}
        </Text>
        <View style={{ gap: space[2] }}>
          {exams.papers.map((paper) => {
            const on = paper.id === exams.current?.id;
            return (
              <PressableScale
                key={paper.id}
                onPress={() => {
                  exams.setCurrent(paper.id);
                  setOpen(false);
                }}
                haptics="selection"
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={{
                  minHeight: 56,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space[3],
                  paddingHorizontal: space[4],
                  borderRadius: radius.lg,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? c.accent : c.border,
                  backgroundColor: on ? c.accentSoft : c.surface,
                }}
              >
                <Text weight="semibold" style={{ flex: 1 }} numberOfLines={2}>
                  {paper.label}
                </Text>
                {paper.isPrimary ? (
                  <View style={{ alignSelf: "center" }}>
                    <Chip label={t("examMain")} tone="highlight" />
                  </View>
                ) : null}
                <Ionicons
                  name={on ? "checkmark-circle" : "ellipse-outline"}
                  size={22}
                  color={on ? c.accent : c.textMuted}
                />
              </PressableScale>
            );
          })}
        </View>
        <Button
          title={t("examManage")}
          icon="add-circle-outline"
          variant="secondary"
          onPress={() => {
            setOpen(false);
            router.push("/my-exams");
          }}
        />
      </Sheet>
    </>
  );
}
