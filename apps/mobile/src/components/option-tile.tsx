import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, type ReactNode } from "react";
import { View, type DimensionValue } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useTheme } from "@/lib/theme.tsx";

import { PressableScale, Text } from "./ui.tsx";

export type OptionState = "idle" | "chosen" | "correct" | "wrong" | "dim";

/**
 * One answer option: a letter marker and the option text on a tappable tile. When it turns
 * correct the marker pops; when it turns wrong the tile gives a short shake. Both play only on
 * the change (not when a reviewed question is first shown) and never under reduced motion.
 * Right and wrong always carry an icon, not colour alone.
 */
export function OptionTile({
  letter,
  state,
  onPress,
  disabled,
  compact,
  width = "100%",
  accessibilityLabel,
  checked,
  children,
}: {
  letter: string;
  state: OptionState;
  onPress: () => void;
  disabled?: boolean;
  /** Feed cards: a smaller marker and padding. */
  compact?: boolean;
  width?: DimensionValue;
  accessibilityLabel: string;
  checked: boolean;
  children: ReactNode;
}) {
  const { c, space, radius, shadow, motion } = useTheme();
  const reduced = useReducedMotion();
  const shake = useSharedValue(0);
  const pop = useSharedValue(1);
  const previous = useRef(state);

  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (reduced || before === state) return;
    if (state === "wrong") {
      shake.value = withSequence(
        withTiming(-7, { duration: 45 }),
        withTiming(7, { duration: 45 }),
        withTiming(-5, { duration: 45 }),
        withTiming(5, { duration: 45 }),
        withTiming(0, { duration: 45 }),
      );
    }
    if (state === "correct") {
      pop.value = withSequence(withTiming(1.3, { duration: 120 }), withSpring(1, motion.spring));
    }
  }, [state, reduced, shake, pop, motion.spring]);

  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));

  const palette = {
    idle: {
      bg: c.surface,
      border: c.border,
      fg: c.text,
      mark: c.surfaceMuted,
      markFg: c.textMuted,
    },
    dim: {
      bg: c.surface,
      border: c.border,
      fg: c.textMuted,
      mark: c.surfaceMuted,
      markFg: c.textMuted,
    },
    chosen: { bg: c.accentSoft, border: c.accent, fg: c.text, mark: c.accent, markFg: c.onAccent },
    correct: {
      bg: c.correctSurface,
      border: c.correct,
      fg: c.text,
      mark: c.correct,
      markFg: c.surface,
    },
    wrong: { bg: c.wrongSurface, border: c.wrong, fg: c.text, mark: c.wrong, markFg: c.surface },
  }[state];
  const marked = state === "correct" || state === "wrong";
  const size = compact ? 28 : 34;

  return (
    <Animated.View style={[{ width }, shakeStyle]}>
      <PressableScale
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="radio"
        accessibilityState={{ checked, disabled: Boolean(disabled) }}
        accessibilityLabel={accessibilityLabel}
        style={{
          minHeight: compact ? 48 : 58,
          flexDirection: "row",
          alignItems: "center",
          gap: space[3],
          paddingHorizontal: compact ? space[3] : space[4],
          paddingVertical: compact ? space[2] : space[3],
          borderRadius: radius.lg,
          borderWidth: state === "idle" || state === "dim" ? 1 : 2,
          borderColor: palette.border,
          backgroundColor: palette.bg,
          boxShadow: state === "idle" ? shadow.sm : undefined,
        }}
        pressedStyle={{ backgroundColor: c.accentSoft, borderColor: c.accent }}
      >
        <Animated.View
          style={[
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: palette.mark,
              alignItems: "center",
              justifyContent: "center",
            },
            popStyle,
          ]}
        >
          {marked ? (
            <Ionicons
              name={state === "correct" ? "checkmark" : "close"}
              size={compact ? 17 : 20}
              color={palette.markFg}
            />
          ) : (
            <Text variant={compact ? "caption" : "label"} weight="bold" color={palette.markFg}>
              {letter}
            </Text>
          )}
        </Animated.View>
        <View style={{ flex: 1, gap: 2 }}>{children}</View>
      </PressableScale>
    </Animated.View>
  );
}
