import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { useT } from "@/i18n/index.ts";
import { useTheme } from "@/lib/theme.tsx";

import { Button, HeroCard, PressableScale, ProgressBar, Row, Text } from "./ui.tsx";

type IconName = ComponentProps<typeof Ionicons>["name"];

function greetingKey(hour: number) {
  if (hour < 12) return "greetMorning" as const;
  if (hour < 17) return "greetAfternoon" as const;
  return "greetEvening" as const;
}

/** A translucent pill for facts on the hero (streak, exam countdown). */
function HeroPill({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress?: () => void;
}) {
  const { onHero, radius, space } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      haptics="selection"
      accessibilityRole={onPress ? "button" : "text"}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        backgroundColor: "rgba(255,255,255,0.18)",
        borderRadius: radius.pill,
        paddingHorizontal: space[3],
        paddingVertical: 4,
      }}
    >
      <Ionicons name={icon} size={14} color={onHero} />
      <Text variant="caption" weight="semibold">
        {label}
      </Text>
      {onPress ? <Ionicons name="chevron-forward" size={12} color={onHero} /> : null}
    </PressableScale>
  );
}

/**
 * The top of Home: a greeting, today's goal as a headline and bar, the streak and the nearest
 * exam, and one clear next step (continue the open set, the daily quiz, or practice).
 */
export function HomeHero({
  answered,
  goal,
  streak,
  exam,
  action,
}: {
  answered: number;
  goal: number;
  streak: number;
  /** The nearest exam with a date: its short label and days left. */
  exam?: { label: string; daysLeft: number; onPress: () => void } | null;
  action: {
    title: string;
    subtitle?: string;
    icon: IconName;
    onPress: () => void;
    loading?: boolean;
  };
}) {
  const { onHero, space } = useTheme();
  const { t } = useT();
  const left = Math.max(0, goal - answered);
  return (
    <HeroCard style={{ gap: space[3] }}>
      <Text variant="label" weight="semibold" style={{ opacity: 0.85 }}>
        {t(greetingKey(new Date().getHours()))}
      </Text>
      <Text variant="title" weight="bold">
        {left === 0 ? t("homeGoalMet") : t("homeToGo", { n: left })}
      </Text>
      <View style={{ gap: space[1] }}>
        <ProgressBar
          value={answered / Math.max(1, goal)}
          color={onHero}
          trackColor="rgba(255,255,255,0.25)"
        />
        <Text variant="caption" style={{ opacity: 0.85 }}>
          {`${t("todayGoal")}: ${t("goalProgress", { n: answered, goal })}`}
        </Text>
      </View>
      <Row style={{ flexWrap: "wrap" }}>
        {streak > 0 ? <HeroPill icon="flame" label={t("streakDays", { n: streak })} /> : null}
        {exam ? (
          <HeroPill
            icon="calendar"
            label={t("examInDays", { n: exam.daysLeft, exam: exam.label })}
            onPress={exam.onPress}
          />
        ) : null}
      </Row>
      {action.subtitle ? (
        <Text variant="caption" numberOfLines={1} style={{ opacity: 0.85 }}>
          {action.subtitle}
        </Text>
      ) : null}
      <Button
        title={action.title}
        icon={action.icon}
        variant="inverse"
        loading={action.loading}
        onPress={action.onPress}
      />
    </HeroCard>
  );
}
