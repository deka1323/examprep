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
 * What the app is showing, as a pill: "All exams" (the default) or one exam. A tap opens the
 * student's exams to switch. `allowAll={false}` for a page that needs exactly one exam
 * (Progress): it shows the main exam while the app shows all.
 */
export function ExamSwitcher({
  tone = "surface",
  allowAll = true,
  compact = false,
}: {
  tone?: "surface" | "hero";
  allowAll?: boolean;
  /** A slimmer pill, for under the greeting on Home. */
  compact?: boolean;
}) {
  const { c, radius, space, onHero } = useTheme();
  const { t } = useT();
  const exams = useCurrentExam();
  const [open, setOpen] = useState(false);
  const showAll = allowAll && exams.all;
  const shown = showAll ? null : allowAll ? exams.current : exams.single;
  if (!showAll && !shown) return null;
  const label = shown ? shown.label : t("examAll");
  const several = exams.papers.length > 1;
  const fg = tone === "hero" ? onHero : c.onAccentSoft;
  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        haptics="selection"
        accessibilityRole="button"
        accessibilityLabel={`${t("examSwitchTitle")}: ${label}`}
        hitSlop={compact ? { top: 4, bottom: 14, left: 8, right: 8 } : undefined}
        style={{
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: 6,
          maxWidth: "100%",
          minHeight: compact ? 28 : 36,
          paddingHorizontal: compact ? space[2] + 2 : space[3],
          borderRadius: radius.pill,
          backgroundColor: tone === "hero" ? "rgba(255,255,255,0.2)" : c.accentSoft,
        }}
      >
        <Ionicons name={showAll ? "layers" : "school"} size={15} color={fg} />
        <Text
          variant={compact ? "caption" : "label"}
          weight="bold"
          color={fg}
          numberOfLines={1}
          style={{ flexShrink: 1 }}
        >
          {label}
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
          {allowAll && several ? (
            <PressableScale
              onPress={() => {
                exams.setCurrent(null);
                setOpen(false);
              }}
              haptics="selection"
              accessibilityRole="radio"
              accessibilityState={{ checked: showAll }}
              style={{
                minHeight: 56,
                flexDirection: "row",
                alignItems: "center",
                gap: space[3],
                paddingHorizontal: space[4],
                paddingVertical: space[2],
                borderRadius: radius.lg,
                borderWidth: showAll ? 2 : 1,
                borderColor: showAll ? c.accent : c.border,
                backgroundColor: showAll ? c.accentSoft : c.surface,
              }}
            >
              <Ionicons name="layers" size={20} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text weight="semibold">{t("examAll")}</Text>
                <Text variant="caption" color={c.textMuted}>
                  {t("examAllHint")}
                </Text>
              </View>
              <Ionicons
                name={showAll ? "checkmark-circle" : "ellipse-outline"}
                size={22}
                color={showAll ? c.accent : c.textMuted}
              />
            </PressableScale>
          ) : null}
          {exams.papers.map((paper) => {
            const on = paper.id === shown?.id;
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
