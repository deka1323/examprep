import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  type DimensionValue,
  type PressableProps,
  type StyleProp,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { fontFamily, useTheme, type TextStyleName, type Weight } from "@/lib/theme.tsx";

import { Backdrop, type BackdropTone } from "./backdrop.tsx";

export type IconName = ComponentProps<typeof Ionicons>["name"];

const BENGALI = /[ঀ-৿]/;

/**
 * The default text colour for everything inside a coloured surface (a HeroCard), so its Text
 * children read white without each one passing a colour.
 */
const ForegroundContext = createContext<string | null>(null);

/** The text colour to use here: the surrounding hero's, or the theme's text colour. */
export function useForeground(): string {
  const { c } = useTheme();
  return useContext(ForegroundContext) ?? c.text;
}

/** A light tap on the phone, for presses and selections. Silently skipped where unsupported. */
export function haptic(kind: "light" | "selection" | "success" | "warning" = "light") {
  const run =
    kind === "selection"
      ? Haptics.selectionAsync()
      : kind === "light"
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        : Haptics.notificationAsync(
            kind === "success"
              ? Haptics.NotificationFeedbackType.Success
              : Haptics.NotificationFeedbackType.Warning,
          );
  run.catch(() => undefined);
}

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
  const foreground = useForeground();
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
        { color: color ?? foreground, fontFamily: fontFamily[script][weight] },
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
  backdrop,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  style?: StyleProp<ViewStyle>;
  /** A soft coloured glow behind the top of the page. */
  backdrop?: BackdropTone;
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
      {backdrop ? <Backdrop tone={backdrop} /> : null}
      {inner}
    </SafeAreaView>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * A Pressable that shrinks slightly while held and springs back, with an optional haptic tap.
 * Every tappable surface in the app goes through this, so taps always feel answered. The scale
 * is skipped when the phone asks for reduced motion.
 */
export function PressableScale({
  children,
  style,
  pressedStyle,
  scale,
  haptics,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  ...props
}: Omit<PressableProps, "style" | "children"> & {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Extra style while the finger is down (e.g. a darker background). */
  pressedStyle?: StyleProp<ViewStyle>;
  scale?: number;
  haptics?: "light" | "selection" | false;
}) {
  const { motion } = useTheme();
  const reduced = useReducedMotion();
  const target = scale ?? motion.pressScale;
  const spring = motion.spring;
  const down = useSharedValue(0);
  const [pressed, setPressed] = useState(false);
  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(down.value === 1 && !reduced ? target : 1, spring) }],
  }));
  return (
    <AnimatedPressable
      {...props}
      disabled={disabled}
      onPressIn={(event) => {
        down.value = 1;
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        down.value = 0;
        setPressed(false);
        onPressOut?.(event);
      }}
      onPress={(event) => {
        if (haptics) haptic(haptics);
        onPress?.(event);
      }}
      style={[style, pressed && pressedStyle, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}

/**
 * A two-stop diagonal gradient filling its parent. Put it first inside a View with overflow:
 * hidden. It measures its parent and draws at that exact size: an SVG sized "100%" is drawn at
 * a stale or partial size on Android when the parent grows after mounting (entering animations,
 * text wrapping), which left part of a card unpainted.
 */
export function Gradient({
  colors,
  vertical,
}: {
  colors: readonly [string, string];
  vertical?: boolean;
}) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors[1] }]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((old) =>
          old && Math.abs(old.width - width) < 1 && Math.abs(old.height - height) < 1
            ? old
            : { width, height },
        );
      }}
    >
      {size ? (
        <Svg width={size.width} height={size.height}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2={vertical ? "0" : "1"} y2="1">
              <Stop offset="0" stopColor={colors[0]} />
              <Stop offset="1" stopColor={colors[1]} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width={size.width} height={size.height} fill={`url(#${id})`} />
        </Svg>
      ) : null}
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
  elevation = "sm",
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  /** How far the card lifts off the page: "flat" drops the shadow (cards inside cards). */
  elevation?: "flat" | "sm" | "md";
}) {
  const { c, radius, space, shadow } = useTheme();
  const base: ViewStyle = {
    backgroundColor: c.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: c.border,
    padding: space[4],
    gap: space[2],
    boxShadow: elevation === "flat" ? undefined : shadow[elevation],
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      haptics="light"
      style={[base, style]}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      {children}
    </PressableScale>
  );
}

/**
 * A card on the brand gradient with white text: the one thing on a screen the eye should land on
 * first (today's goal, continue studying, a result). Text inside defaults to the hero colour.
 */
export function HeroCard({
  children,
  style,
  onPress,
  accessibilityLabel,
  tone = "hero",
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  /** hero: brand indigo-violet; warm: streak orange; fit: fitness green. */
  tone?: "hero" | "warm" | "fit";
}) {
  const { gradient, onHero, c, radius, space, shadow } = useTheme();
  const foreground = tone === "warm" ? c.onHighlight : onHero;
  const base: ViewStyle = {
    borderRadius: radius.card,
    padding: space[5],
    gap: space[2],
    overflow: "hidden",
    boxShadow: shadow.md,
  };
  const body = (
    <ForegroundContext.Provider value={foreground}>
      <Gradient colors={gradient[tone]} />
      {children}
    </ForegroundContext.Provider>
  );
  if (!onPress) return <View style={[base, style]}>{body}</View>;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      haptics="light"
      style={[base, style]}
    >
      {body}
    </PressableScale>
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
  /** inverse: a white button for use on a HeroCard; glass: a translucent one beside it. */
  variant?: "primary" | "secondary" | "ghost" | "inverse" | "glass";
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, radius, space, gradient, onHero, shadow } = useTheme();
  const inactive = Boolean(disabled || loading);
  const colors = {
    primary: { bg: c.accent, fg: onHero, border: "transparent" },
    secondary: { bg: c.surface, fg: c.text, border: c.border },
    ghost: { bg: "transparent", fg: c.accent, border: "transparent" },
    inverse: { bg: onHero, fg: gradient.hero[0], border: "transparent" },
    glass: { bg: "rgba(255,255,255,0.18)", fg: onHero, border: "rgba(255,255,255,0.35)" },
  }[variant];
  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      haptics="light"
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive }}
      style={[
        {
          minHeight: 52,
          borderRadius: radius.lg,
          backgroundColor: colors.bg,
          borderWidth: 1,
          borderColor: colors.border,
          paddingHorizontal: space[5],
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: space[2],
          overflow: "hidden",
          opacity: disabled ? 0.5 : 1,
          boxShadow:
            variant === "primary" && !disabled
              ? shadow.glow
              : variant === "secondary" || variant === "inverse"
                ? shadow.sm
                : undefined,
        },
        style,
      ]}
      pressedStyle={variant === "ghost" ? { backgroundColor: c.accentSoft } : { opacity: 0.92 }}
    >
      {variant === "primary" ? <Gradient colors={gradient.hero} /> : null}
      {loading ? <ActivityIndicator color={colors.fg} /> : null}
      {!loading && icon ? <Ionicons name={icon} size={20} color={colors.fg} /> : null}
      <Text variant="label" weight="semibold" color={colors.fg} style={{ fontSize: 16 }}>
        {title}
      </Text>
    </PressableScale>
  );
}

export function IconButton({
  icon,
  label,
  onPress,
  active,
  ...props
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
} & Omit<PressableProps, "onPress" | "style" | "children">) {
  const { c, radius } = useTheme();
  return (
    <PressableScale
      {...props}
      onPress={onPress}
      haptics="selection"
      scale={0.9}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={{
        width: 48,
        height: 48,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: active ? c.accentSoft : "transparent",
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <Ionicons name={icon} size={22} color={active ? c.onAccentSoft : c.textMuted} />
    </PressableScale>
  );
}

type Tone = "neutral" | "good" | "bad" | "warn" | "accent" | "highlight";

function useTone(tone: Tone) {
  const { c } = useTheme();
  return {
    neutral: { bg: c.surfaceMuted, fg: c.textMuted },
    good: { bg: c.correctSurface, fg: c.correct },
    bad: { bg: c.wrongSurface, fg: c.wrong },
    warn: { bg: c.cautionSurface, fg: c.caution },
    accent: { bg: c.accentSoft, fg: c.onAccentSoft },
    highlight: { bg: c.highlightSoft, fg: c.onHighlightSoft },
  }[tone];
}

export function Chip({
  label,
  selected,
  onPress,
  tone = "neutral",
  icon,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  tone?: Tone;
  icon?: IconName;
}) {
  const { c, radius, space } = useTheme();
  const toned = useTone(tone);
  const palette = selected ? { bg: c.accent, fg: c.onAccent } : toned;
  const body = (
    <>
      {icon ? <Ionicons name={icon} size={14} color={palette.fg} /> : null}
      <Text variant="caption" weight="semibold" color={palette.fg}>
        {label}
      </Text>
    </>
  );
  const style: ViewStyle = {
    backgroundColor: palette.bg,
    borderRadius: radius.pill,
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: space[1],
  };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <PressableScale
      onPress={onPress}
      haptics="selection"
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      style={[style, { minHeight: 40, paddingHorizontal: space[4] }]}
    >
      {body}
    </PressableScale>
  );
}

/** An icon on a tinted rounded square: list rows, stat tiles, empty states. */
export function IconBadge({
  icon,
  tone = "accent",
  category,
  size = 40,
}: {
  icon: IconName;
  tone?: Tone;
  /** A subject or topic key: uses its category colour instead of `tone`. */
  category?: string;
  size?: number;
}) {
  const theme = useTheme();
  const toned = useTone(tone);
  const palette = category
    ? { bg: theme.category(category).soft, fg: theme.category(category).onSoft }
    : toned;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        backgroundColor: palette.bg,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons name={icon} size={Math.round(size * 0.5)} color={palette.fg} />
    </View>
  );
}

/** A person's initials on their own colour (stable per name), with an optional ring. */
export function Avatar({
  name,
  size = 40,
  ring,
}: {
  name: string;
  size?: number;
  /** A ring colour, e.g. a medal for the top three. */
  ring?: string;
}) {
  const { category } = useTheme();
  const tint = category(name);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? "")
      .join("")
      .toUpperCase() || "?";
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tint.soft,
        borderWidth: ring ? 3 : 0,
        borderColor: ring,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text weight="bold" color={tint.onSoft} style={{ fontSize: Math.round(size * 0.38) }}>
        {initials}
      </Text>
    </View>
  );
}

/** A big number with a label: streak days, accuracy, questions done. */
export function StatTile({
  value,
  label,
  icon,
  tone = "accent",
  style,
}: {
  value: string | number;
  label: string;
  icon?: IconName;
  tone?: Tone;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, space } = useTheme();
  return (
    <Card style={[{ flex: 1, gap: space[1], padding: space[3] }, style]}>
      {icon ? <IconBadge icon={icon} tone={tone} size={32} /> : null}
      <Text
        variant="title"
        weight="bold"
        style={{ fontVariant: ["tabular-nums"], marginTop: icon ? space[1] : 0 }}
      >
        {String(value)}
      </Text>
      <Text variant="caption" color={c.textMuted}>
        {label}
      </Text>
    </Card>
  );
}

export function ProgressBar({
  value,
  color,
  trackColor,
  height = 8,
}: {
  value: number;
  color?: string;
  /** The empty part; defaults to surfaceMuted (pass a translucent white on a HeroCard). */
  trackColor?: string;
  height?: number;
}) {
  const { c, radius, gradient } = useTheme();
  const reduced = useReducedMotion();
  const clamped = Math.min(1, Math.max(0, value));
  const width = useSharedValue(reduced ? clamped : 0);
  useEffect(() => {
    width.value = reduced ? clamped : withTiming(clamped, { duration: 600 });
  }, [clamped, reduced, width]);
  const fill = useAnimatedStyle(() => ({
    width: `${width.value * 100}%` as DimensionValue,
  }));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={{
        height,
        borderRadius: radius.pill,
        backgroundColor: trackColor ?? c.surfaceMuted,
        overflow: "hidden",
      }}
    >
      <Animated.View
        style={[
          { height: "100%", borderRadius: radius.pill, overflow: "hidden" },
          color ? { backgroundColor: color } : null,
          fill,
        ]}
      >
        {color ? null : <Gradient colors={gradient.progress} />}
      </Animated.View>
    </View>
  );
}

/** A softly pulsing placeholder block, shown in place of content that is loading. */
export function Skeleton({
  width = "100%",
  height = 16,
  rounded,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  rounded?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, radius } = useTheme();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!reduced) opacity.value = withRepeat(withTiming(0.45, { duration: 800 }), -1, true);
  }, [opacity, reduced]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width,
          height,
          borderRadius: rounded ? radius.pill : radius.sm,
          backgroundColor: c.surfaceMuted,
        },
        pulse,
        style,
      ]}
    />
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
  icon?: IconName;
}) {
  const { c, space } = useTheme();
  return (
    <Card style={{ alignItems: "center", paddingVertical: space[8], gap: space[3] }}>
      <IconBadge icon={icon} tone="accent" size={56} />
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
