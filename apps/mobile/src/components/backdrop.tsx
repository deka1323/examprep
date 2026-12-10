import { useId } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import { useTheme } from "@/lib/theme.tsx";

/** Colour pairs for a page's backdrop glow: a main glow and a second one across from it. */
const TONES = {
  violet: ["#7C3AED", "#38BDF8"],
  orange: ["#F97316", "#F472B6"],
  teal: ["#14B8A6", "#6366F1"],
  sky: ["#0EA5E9", "#A78BFA"],
  rose: ["#F43F5E", "#F59E0B"],
} as const;

export type BackdropTone = keyof typeof TONES;

/**
 * A page's soft background: a tinted wash at the top with two blurred colour glows, fading
 * into the plain background further down. Purely decorative and fixed behind the content.
 */
export function Backdrop({ tone }: { tone: BackdropTone }) {
  const { name, c } = useTheme();
  const { width } = useWindowDimensions();
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [a, b] = TONES[tone];
  const dark = name === "dark";
  const strength = dark ? 0.28 : name === "sepia" ? 0.14 : 0.22;
  const height = 420;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={`w${id}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={a} stopOpacity={strength * 0.45} />
            <Stop offset="1" stopColor={c.background} stopOpacity={0} />
          </LinearGradient>
          <RadialGradient id={`a${id}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={a} stopOpacity={strength} />
            <Stop offset="1" stopColor={a} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id={`b${id}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={b} stopOpacity={strength * 0.8} />
            <Stop offset="1" stopColor={b} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={width} height={height} fill={`url(#w${id})`} />
        <Circle cx={width * 0.92} cy={40} r={width * 0.55} fill={`url(#a${id})`} />
        <Circle cx={width * 0.05} cy={170} r={width * 0.45} fill={`url(#b${id})`} />
      </Svg>
    </View>
  );
}
