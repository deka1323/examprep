import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text as RNText,
  View,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { fontFamily, useTheme, type TextStyleName, type Weight } from "@/lib/theme.tsx";

const BENGALI = /[ঀ-৿]/;

/**
 * Text in the right typeface: Noto Sans Bengali whenever Assamese script appears (ৰ, ৱ and
 * conjuncts render correctly), Inter otherwise.
 */
export function Text({
  variant = "body",
  weight = "regular",
  color,
  reading,
  style,
  children,
  ...props
}: TextProps & {
  variant?: TextStyleName;
  weight?: Weight;
  color?: string;
  /** Follows the student's reading size (question text does by default). */
  reading?: boolean;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const text =
    typeof children === "string"
      ? children
      : Array.isArray(children)
        ? children.filter((part) => typeof part === "string").join("")
        : "";
  const script = BENGALI.test(text) ? "as" : "en";
  return (
    <RNText
      {...props}
      style={[
        theme.type(variant, reading),
        { color: color ?? theme.c.text, fontFamily: fontFamily[script][weight] },
        style,
      ]}
    >
      {children}
    </RNText>
  );
}

export function Screen({
  children,
  scroll = true,
  edges = ["top"],
  style,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  style?: StyleProp<ViewStyle>;
}) {
  const { c, space } = useTheme();
  const inner = scroll ? (
    <ScrollView
      contentContainerStyle={[
        { padding: space[4], gap: space[4], paddingBottom: space[12] },
        style,
      ]}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, style]}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: c.background }}>
      {inner}
    </SafeAreaView>
  );
}

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const { c, radius, space } = useTheme();
  const base: ViewStyle = {
    backgroundColor: c.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: space[4],
    gap: space[2],
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [base, pressed && { backgroundColor: c.surfaceMuted }, style]}
    >
      {children}
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  icon,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost";
  icon?: ComponentProps<typeof Ionicons>["name"];
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, radius, space } = useTheme();
  const colors = {
    primary: { bg: c.accent, fg: c.onAccent, border: c.accent },
    secondary: { bg: c.surface, fg: c.text, border: c.border },
    ghost: { bg: "transparent", fg: c.accent, border: "transparent" },
  }[variant];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || loading) }}
      style={({ pressed }) => [
        {
          minHeight: 52,
          borderRadius: radius.md,
          backgroundColor: colors.bg,
          borderWidth: 1,
          borderColor: colors.border,
          paddingHorizontal: space[5],
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: space[2],
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={colors.fg} /> : null}
      {!loading && icon ? <Ionicons name={icon} size={20} color={colors.fg} /> : null}
      <Text variant="label" weight="semibold" color={colors.fg} style={{ fontSize: 16 }}>
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  active,
  ...props
}: {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  active?: boolean;
} & Omit<PressableProps, "onPress">) {
  const { c, radius } = useTheme();
  return (
    <Pressable
      {...props}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || active ? c.surfaceMuted : "transparent",
      })}
    >
      <Ionicons name={icon} size={22} color={active ? c.accent : c.textMuted} />
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  tone = "neutral",
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  tone?: "neutral" | "good" | "bad" | "warn" | "accent";
}) {
  const { c, radius, space } = useTheme();
  const palette = {
    neutral: { bg: c.surfaceMuted, fg: c.textMuted },
    good: { bg: c.correctSurface, fg: c.correct },
    bad: { bg: c.wrongSurface, fg: c.wrong },
    warn: { bg: c.cautionSurface, fg: c.caution },
    accent: { bg: c.accent, fg: c.onAccent },
  }[selected ? "accent" : tone];
  const body = (
    <Text variant="caption" weight="semibold" color={palette.fg}>
      {label}
    </Text>
  );
  const style: ViewStyle = {
    backgroundColor: palette.bg,
    borderRadius: radius.pill,
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    alignSelf: "flex-start",
  };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      style={[style, { minHeight: 40, justifyContent: "center", paddingHorizontal: space[4] }]}
    >
      {body}
    </Pressable>
  );
}

export function ProgressBar({ value, color }: { value: number; color?: string }) {
  const { c, radius } = useTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
      style={{
        height: 6,
        borderRadius: radius.pill,
        backgroundColor: c.surfaceMuted,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          width: `${Math.min(1, Math.max(0, value)) * 100}%`,
          height: "100%",
          backgroundColor: color ?? c.accent,
        }}
      />
    </View>
  );
}

export function Loading() {
  const { c } = useTheme();
  return (
    <View style={{ padding: 32, alignItems: "center" }}>
      <ActivityIndicator color={c.accent} />
    </View>
  );
}

export function Message({
  title,
  body,
  action,
  onAction,
  icon = "information-circle-outline",
}: {
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  icon?: ComponentProps<typeof Ionicons>["name"];
}) {
  const { c, space } = useTheme();
  return (
    <Card style={{ alignItems: "center", paddingVertical: space[8] }}>
      <Ionicons name={icon} size={32} color={c.textMuted} />
      <Text variant="heading" weight="semibold" style={{ textAlign: "center" }}>
        {title}
      </Text>
      {body ? (
        <Text color={c.textMuted} style={{ textAlign: "center" }}>
          {body}
        </Text>
      ) : null}
      {action && onAction ? (
        <Button
          title={action}
          onPress={onAction}
          variant="secondary"
          style={{ marginTop: space[2] }}
        />
      ) : null}
    </Card>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 8 }, style]}>{children}</View>
  );
}

export type { TextStyle };
