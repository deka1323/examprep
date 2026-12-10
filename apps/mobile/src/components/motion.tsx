import { useEffect, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  withSpring,
} from "react-native-reanimated";

import { useTheme } from "@/lib/theme.tsx";

import { haptic, PressableScale, Text } from "./ui.tsx";

/**
 * Content that rises into place when a screen opens: each item a little after the one before,
 * so a page reads top to bottom. Skipped under reduced motion.
 */
export function Rise({
  index = 0,
  children,
  style,
}: {
  index?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.delay(Math.min(index, 10) * 55).duration(420)}
      style={style}
    >
      {children}
    </Animated.View>
  );
}

/** A segmented switch whose highlight slides to the chosen option. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const { c, radius, space, shadow, motion } = useTheme();
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const segment = width ? (width - space[1] * 2) / options.length : 0;
  const indicator = useAnimatedStyle(() => ({
    transform: [{ translateX: withSpring(index * segment, motion.spring) }],
  }));
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={{
        flexDirection: "row",
        padding: space[1],
        borderRadius: radius.lg,
        backgroundColor: c.surfaceMuted,
      }}
    >
      {segment ? (
        <Animated.View
          style={[
            {
              position: "absolute",
              top: space[1],
              bottom: space[1],
              left: space[1],
              width: segment,
              borderRadius: radius.md,
              backgroundColor: c.surface,
              boxShadow: shadow.sm,
            },
            indicator,
          ]}
        />
      ) : null}
      {options.map((option) => {
        const on = option.value === value;
        return (
          <PressableScale
            key={option.value}
            onPress={() => {
              if (!on) haptic("selection");
              onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={{ flex: 1, minHeight: 42, alignItems: "center", justifyContent: "center" }}
          >
            <Text weight={on ? "bold" : "medium"} color={on ? c.text : c.textMuted}>
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Re-renders once a minute (greetings, countdowns). */
export function useMinute() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
