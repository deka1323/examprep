import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { useTheme } from "@/lib/theme.tsx";

import { Icon3D, type Icon3DName } from "./icon3d.tsx";
import { Gradient, PressableScale, Text } from "./ui.tsx";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** Vivid two-stop fills for feature icons (white glyph on top), one per feature. */
export const featureColors = {
  violet: ["#6D28D9", "#A78BFA"],
  sky: ["#0369A1", "#38BDF8"],
  teal: ["#0F766E", "#2DD4BF"],
  orange: ["#EA580C", "#FBBF24"],
  indigo: ["#4338CA", "#818CF8"],
  pink: ["#BE185D", "#F472B6"],
  green: ["#15803D", "#4ADE80"],
  rose: ["#BE123C", "#FB7185"],
} as const satisfies Record<string, readonly [string, string]>;
export type FeatureColor = keyof typeof featureColors;

/** A feature's icon on its own gradient square. */
export function FeatureIcon({
  icon,
  color,
  size = 48,
}: {
  icon: IconName;
  color: FeatureColor;
  size?: number;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Gradient colors={featureColors[color]} />
      <Ionicons name={icon} size={Math.round(size * 0.5)} color="#FFFFFF" />
    </View>
  );
}

/** A 3D icon on a soft tint of a feature colour: list rows, page heroes and empty states. */
export function IconTile({
  art,
  color,
  size = 52,
}: {
  art: Icon3DName;
  color: FeatureColor;
  size?: number;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.34),
        backgroundColor: `${featureColors[color][1]}2E`,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon3D name={art} size={Math.round(size * 0.68)} />
    </View>
  );
}

/**
 * A feature on Home: a 3D picture on its colour's soft tint, with a short name under it, three
 * to a row (the grid students know from payment and shopping apps).
 */
export function FeatureShortcut({
  art,
  color,
  title,
  badge,
  iconSize = 56,
  onPress,
}: {
  art: Icon3DName;
  color: FeatureColor;
  title: string;
  badge?: number;
  /** Smaller on short phones, so Home fits on one screen. */
  iconSize?: number;
  onPress: () => void;
}) {
  const { c, space, radius, shadow } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      haptics="light"
      scale={0.93}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${title}, ${badge}` : title}
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: iconSize < 40 ? space[1] : 6,
        paddingVertical: iconSize < 40 ? space[1] : iconSize < 50 ? space[2] : space[3],
        paddingHorizontal: space[1],
        borderRadius: radius.card,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
        boxShadow: shadow.sm,
      }}
      pressedStyle={{ backgroundColor: c.surfaceMuted }}
    >
      <View>
        <IconTile art={art} color={color} size={iconSize} />
        {badge ? (
          <View
            style={{
              position: "absolute",
              top: -6,
              right: -8,
              minWidth: 22,
              height: 22,
              paddingHorizontal: 5,
              borderRadius: 11,
              borderWidth: 2,
              borderColor: c.surface,
              backgroundColor: c.wrong,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text variant="caption" weight="bold" color="#FFFFFF" style={{ fontSize: 11 }}>
              {badge > 99 ? "99+" : String(badge)}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        variant="caption"
        weight="semibold"
        numberOfLines={2}
        style={{ textAlign: "center", fontSize: iconSize < 40 ? 12 : 13, lineHeight: 16 }}
      >
        {title}
      </Text>
    </PressableScale>
  );
}
