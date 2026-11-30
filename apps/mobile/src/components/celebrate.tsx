import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";

import { useTheme } from "@/lib/theme.tsx";

import { Text, useForeground } from "./ui.tsx";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** A number that counts up from 0 to `value` once, over `duration` ms (instantly under reduced motion). */
export function useCountUp(value: number, duration = 800): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return;
    }
    const start = Date.now();
    let frame = 0;
    const tick = () => {
      const progress = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setShown(Math.round(value * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration, reduced]);
  return shown;
}

/**
 * A ring that fills to `value` (0–1) with the percentage counting up in the middle. Reads the
 * surrounding foreground colour, so it works on a HeroCard and on a plain card alike.
 */
export function ScoreRing({
  value,
  size = 112,
  stroke = 10,
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  /** Small text under the percentage. */
  label?: string;
}) {
  const { c } = useTheme();
  const foreground = useForeground();
  const onColour = foreground !== c.text;
  const reduced = useReducedMotion();
  const clamped = Math.min(1, Math.max(0, value));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const fill = useSharedValue(reduced ? clamped : 0);
  useEffect(() => {
    fill.value = reduced
      ? clamped
      : withDelay(150, withTiming(clamped, { duration: 900, easing: Easing.out(Easing.cubic) }));
  }, [clamped, reduced, fill]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: circumference * (1 - fill.value) }));
  const percent = useCountUp(Math.round(clamped * 100), 1000);

  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={onColour ? "rgba(255,255,255,0.25)" : c.surfaceMuted}
          strokeWidth={stroke}
          fill="none"
        />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={onColour ? foreground : c.accent}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          animatedProps={arc}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text variant="title" weight="bold" style={{ fontVariant: ["tabular-nums"] }}>
        {`${percent}%`}
      </Text>
      {label ? (
        <Text variant="caption" weight="medium" style={{ opacity: 0.85, marginTop: -2 }}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

function Piece({
  x,
  delay,
  color,
  drift,
  spin,
  height,
}: {
  x: number;
  delay: number;
  color: string;
  drift: number;
  spin: number;
  height: number;
}) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(delay, withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }));
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value < 0.8 ? 1 : (1 - t.value) * 5,
    transform: [
      { translateY: -20 + t.value * height },
      { translateX: drift * t.value },
      { rotate: `${spin * t.value}deg` },
    ],
  }));
  return (
    <Animated.View
      style={[
        { position: "absolute", top: 0, left: `${x}%`, width: 8, height: 12, borderRadius: 2 },
        { backgroundColor: color },
        style,
      ]}
    />
  );
}

/**
 * A short, one-off burst of confetti falling over its parent: for a strong result, never for a
 * weak one. Renders nothing under reduced motion. Doesn't block taps.
 */
export function Confetti({ height = 360, count = 28 }: { height?: number; count?: number }) {
  const reduced = useReducedMotion();
  const { gradient, c } = useTheme();
  const pieces = useMemo(() => {
    const palette = [...gradient.hero, ...gradient.warm, c.correct];
    return Array.from({ length: count }, (_, i) => ({
      x: Math.random() * 96,
      delay: Math.random() * 400,
      color: palette[i % palette.length]!,
      drift: (Math.random() - 0.5) * 80,
      spin: (Math.random() - 0.5) * 720,
    }));
  }, [count, gradient, c.correct]);
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
      {pieces.map((piece, i) => (
        <Piece key={i} {...piece} height={height} />
      ))}
    </View>
  );
}
