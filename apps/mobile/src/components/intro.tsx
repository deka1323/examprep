import { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, Polygon, RadialGradient, Stop } from "react-native-svg";

import { useTheme } from "@/lib/theme.tsx";

import emblemPng from "../../assets/brand/jagoron-emblem.png";

/** Brand colours for the opening screen. The light background matches the native splash. */
export const INTRO_BG = { light: "#FFF8EE", dark: "#0B1424" } as const;
const PALETTE = {
  light: {
    bg: INTRO_BG.light,
    ink: "#1A3358",
    sub: "#5B6478",
    red: "#C8102E",
    glow: 0.55,
    ray: 0.22,
  },
  dark: {
    bg: INTRO_BG.dark,
    ink: "#F4F1EA",
    sub: "#A8B0C2",
    red: "#E0485E",
    glow: 0.35,
    ray: 0.14,
  },
};
const SUN = "#FFB020";

/** When each beat starts (ms). Reduced motion keeps the story but drops the movement. */
const FULL = {
  emblem: 150,
  ripple: 650,
  nameEn: 750,
  swap: 1900,
  nameAs: 2050,
  line: 2300,
  tagAs: 2450,
  tagEn: 2650,
  end: 3900,
};
const CALM = {
  emblem: 0,
  ripple: 0,
  nameEn: 250,
  swap: 1300,
  nameAs: 1350,
  line: 1500,
  tagAs: 1500,
  tagEn: 1600,
  end: 2500,
};

const easeOut = Easing.out(Easing.cubic);

/**
 * The opening screen on every cold start: the emblem rises out of a dawn glow, "Assam Jagoron"
 * turns into "অসম জাগৰণ", and both taglines follow. It stays (glow breathing) until the app is ready,
 * then fades into the first screen. A tap skips it once the app is ready.
 */
export function Intro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const theme = useTheme();
  const p = PALETTE[theme.name === "dark" ? "dark" : "light"];
  const reduced = useReducedMotion();
  const T = reduced ? CALM : FULL;
  const { width } = useWindowDimensions();
  const emblemSize = Math.min(width * 0.5, 230);
  const raysSize = Math.min(width * 1.7, 760);

  const glow = useSharedValue(0);
  const glowScale = useSharedValue(0.4);
  const rays = useSharedValue(0);
  const spin = useSharedValue(0);
  const emblem = useSharedValue(0);
  const emblemScale = useSharedValue(reduced ? 1 : 0.35);
  const emblemY = useSharedValue(reduced ? 0 : 30);
  const ripple = useSharedValue(0);
  const en = useSharedValue(0);
  const enY = useSharedValue(reduced ? 0 : 14);
  const enSpacing = useSharedValue(reduced ? 3 : 14);
  const as = useSharedValue(0);
  const asY = useSharedValue(reduced ? 0 : 12);
  const line = useSharedValue(0);
  const tagAs = useSharedValue(0);
  const tagEn = useSharedValue(0);
  const screen = useSharedValue(1);
  const zoom = useSharedValue(1);

  useEffect(() => {
    const fade = (ms: number) => withTiming(1, { duration: ms, easing: easeOut });
    if (reduced) {
      glow.value = fade(400);
      glowScale.value = 1;
      rays.value = fade(400);
    } else {
      glow.value = fade(900);
      glowScale.value = withSequence(
        withTiming(1, { duration: 1200, easing: easeOut }),
        withRepeat(
          withSequence(
            withTiming(1.07, { duration: 1600, easing: Easing.inOut(Easing.sin) }),
            withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.sin) }),
          ),
          -1,
        ),
      );
      rays.value = withDelay(300, fade(1000));
      spin.value = withRepeat(withTiming(360, { duration: 60_000, easing: Easing.linear }), -1);
      emblemScale.value = withDelay(
        T.emblem,
        withSpring(1, { damping: 11, stiffness: 110, mass: 0.9 }),
      );
      emblemY.value = withDelay(T.emblem, withSpring(0, { damping: 14, stiffness: 100 }));
      ripple.value = withDelay(T.ripple, withTiming(1, { duration: 1000, easing: easeOut }));
      // In, then up and out when the Assamese name takes over.
      enY.value = withSequence(
        withDelay(T.nameEn, withTiming(0, { duration: 600, easing: easeOut })),
        withDelay(T.swap - T.nameEn - 600, withTiming(-12, { duration: 350, easing: easeOut })),
      );
      enSpacing.value = withDelay(T.nameEn, withTiming(3, { duration: 900, easing: easeOut }));
      asY.value = withDelay(T.nameAs, withTiming(0, { duration: 550, easing: easeOut }));
    }
    emblem.value = withDelay(T.emblem, fade(reduced ? 400 : 500));
    en.value = withSequence(
      withDelay(T.nameEn, fade(500)),
      withDelay(T.swap - T.nameEn - 500, withTiming(0, { duration: 350, easing: easeOut })),
    );
    as.value = withDelay(T.nameAs, fade(450));
    line.value = withDelay(T.line, fade(500));
    tagAs.value = withDelay(T.tagAs, fade(500));
    tagEn.value = withDelay(T.tagEn, fade(500));
    // Shared values are stable; this runs once on mount.
  }, []);

  const [minDone, setMinDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMinDone(true), T.end);
    return () => clearTimeout(t);
  }, [T.end]);

  const leaving = useRef(false);
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    screen.value = withTiming(0, { duration: 450, easing: easeOut });
    if (!reduced) zoom.value = withTiming(1.05, { duration: 450, easing: easeOut });
    setTimeout(onDone, 480);
  };
  useEffect(() => {
    if (minDone && ready) leave();
  }, [minDone, ready]);

  const screenStyle = useAnimatedStyle(() => ({ opacity: screen.value }));
  const zoomStyle = useAnimatedStyle(() => ({ transform: [{ scale: zoom.value }] }));
  const glowStyle = useAnimatedStyle(() => ({
    opacity: glow.value,
    transform: [{ scale: glowScale.value }],
  }));
  const raysStyle = useAnimatedStyle(() => ({
    opacity: rays.value,
    transform: [{ rotate: `${spin.value}deg` }],
  }));
  const emblemStyle = useAnimatedStyle(() => ({
    opacity: emblem.value,
    transform: [{ translateY: emblemY.value }, { scale: emblemScale.value }],
  }));
  const rippleStyle = useAnimatedStyle(() => ({
    opacity: ripple.value === 0 ? 0 : 0.45 * (1 - ripple.value),
    transform: [{ scale: 0.95 + ripple.value * 0.6 }],
  }));
  const enStyle = useAnimatedStyle(() => ({
    opacity: en.value,
    letterSpacing: enSpacing.value,
    transform: [{ translateY: enY.value }],
  }));
  const asStyle = useAnimatedStyle(() => ({
    opacity: as.value,
    transform: [{ translateY: asY.value }],
  }));
  const lineStyle = useAnimatedStyle(() => ({
    opacity: line.value,
    transform: [{ scaleX: line.value }],
  }));
  const lift = reduced ? 0 : 10;
  const rise = (v: SharedValue<number>) => {
    "worklet";
    return {
      opacity: v.value,
      transform: [{ translateY: (1 - v.value) * lift }],
    };
  };
  const tagAsStyle = useAnimatedStyle(() => rise(tagAs));
  const tagEnStyle = useAnimatedStyle(() => rise(tagEn));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: p.bg }, screenStyle]}>
      <Pressable
        style={styles.fill}
        onPress={() => ready && leave()}
        accessible
        accessibilityRole="image"
        accessibilityLabel="Assam Jagoron, অসম জাগৰণ. প্ৰতিদিনৰ প্ৰস্তুতি, সপোনৰ চাকৰি. Every day closer to your dream government job."
      >
        <Animated.View style={[styles.fill, zoomStyle]}>
          <View style={styles.center}>
            <View style={{ width: emblemSize, height: emblemSize }}>
              {/* Sun rays and dawn glow, centred on the emblem. */}
              <View
                pointerEvents="none"
                style={[
                  styles.behind,
                  {
                    left: (emblemSize - raysSize) / 2,
                    top: (emblemSize - raysSize) / 2,
                    width: raysSize,
                    height: raysSize,
                  },
                ]}
              >
                <Animated.View style={[StyleSheet.absoluteFill, raysStyle]}>
                  <Rays size={raysSize} opacity={p.ray} />
                </Animated.View>
                <Animated.View style={[StyleSheet.absoluteFill, glowStyle]}>
                  <Glow size={raysSize} opacity={p.glow} />
                </Animated.View>
              </View>
              <Animated.View
                style={[
                  StyleSheet.absoluteFill,
                  { borderRadius: emblemSize / 2, borderWidth: 2, borderColor: SUN },
                  rippleStyle,
                ]}
              />
              <Animated.View style={[StyleSheet.absoluteFill, emblemStyle]}>
                <Image
                  source={emblemPng}
                  style={{ width: emblemSize, height: emblemSize }}
                  resizeMode="contain"
                />
              </Animated.View>
            </View>

            <View style={styles.placeBox}>
              <Animated.Text
                allowFontScaling={false}
                style={[styles.placeEn, { color: p.red }, enStyle]}
              >
                Assam
              </Animated.Text>
              <Animated.Text
                allowFontScaling={false}
                style={[styles.placeAs, { color: p.red }, asStyle]}
              >
                অসম
              </Animated.Text>
            </View>
            <View style={styles.nameBox}>
              <Animated.Text
                allowFontScaling={false}
                style={[styles.nameEn, { color: p.ink }, enStyle]}
              >
                Jagoron
              </Animated.Text>
              <Animated.Text
                allowFontScaling={false}
                style={[styles.nameAs, { color: p.ink }, asStyle]}
              >
                জাগৰণ
              </Animated.Text>
            </View>

            <Animated.View style={[styles.divider, lineStyle]}>
              <View style={[styles.rule, { backgroundColor: p.red }]} />
              <View style={[styles.diamond, { backgroundColor: p.red }]} />
              <View style={[styles.rule, { backgroundColor: p.red }]} />
            </Animated.View>

            <Animated.View style={tagAsStyle}>
              <Text allowFontScaling={false} style={[styles.tagAs, { color: p.ink }]}>
                প্ৰতিদিনৰ প্ৰস্তুতি, সপোনৰ চাকৰি
              </Text>
            </Animated.View>
            <Animated.View style={tagEnStyle}>
              <Text allowFontScaling={false} style={[styles.tagEn, { color: p.sub }]}>
                Every day closer to your dream government job
              </Text>
            </Animated.View>
          </View>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

function Glow({ size, opacity }: { size: number; opacity: number }) {
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={SUN} stopOpacity={opacity} />
          <Stop offset="0.35" stopColor={SUN} stopOpacity={opacity * 0.45} />
          <Stop offset="1" stopColor={SUN} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size * 0.36} fill="url(#glow)" />
    </Svg>
  );
}

const RAY_COUNT = 24;
function Rays({ size, opacity }: { size: number; opacity: number }) {
  const c = size / 2;
  const r = size / 2;
  const half = (Math.PI / RAY_COUNT) * 0.35;
  const points = Array.from({ length: RAY_COUNT }, (_, i) => {
    const a = (i / RAY_COUNT) * Math.PI * 2;
    const x1 = c + Math.cos(a - half) * r;
    const y1 = c + Math.sin(a - half) * r;
    const x2 = c + Math.cos(a + half) * r;
    const y2 = c + Math.sin(a + half) * r;
    return `${c},${c} ${x1},${y1} ${x2},${y2}`;
  });
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id="ray" cx="50%" cy="50%" r="50%">
          <Stop offset="0.15" stopColor={SUN} stopOpacity={opacity} />
          <Stop offset="1" stopColor={SUN} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <G fill="url(#ray)">
        {points.map((pts) => (
          <Polygon key={pts} points={pts} />
        ))}
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 },
  behind: { position: "absolute" },
  placeBox: {
    marginTop: 20,
    height: 36,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
  },
  placeEn: {
    position: "absolute",
    fontFamily: "Inter_700Bold",
    fontSize: 22,
    lineHeight: 30,
    includeFontPadding: false,
  },
  placeAs: {
    position: "absolute",
    fontFamily: "NotoSansBengali_700Bold",
    fontSize: 24,
    lineHeight: 36,
    includeFontPadding: false,
  },
  nameBox: {
    height: 64,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
  },
  nameEn: {
    position: "absolute",
    fontFamily: "Inter_700Bold",
    fontSize: 40,
    lineHeight: 52,
    includeFontPadding: false,
  },
  nameAs: {
    position: "absolute",
    fontFamily: "NotoSansBengali_700Bold",
    fontSize: 40,
    lineHeight: 64,
    includeFontPadding: false,
  },
  divider: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10, marginBottom: 14 },
  rule: { width: 28, height: 2, borderRadius: 1 },
  diamond: { width: 7, height: 7, transform: [{ rotate: "45deg" }] },
  tagAs: {
    fontFamily: "NotoSansBengali_500Medium",
    fontSize: 18,
    lineHeight: 28,
    textAlign: "center",
  },
  tagEn: {
    fontFamily: "Inter_500Medium",
    fontSize: 14,
    lineHeight: 20,
    marginTop: 6,
    textAlign: "center",
    letterSpacing: 0.2,
  },
});
