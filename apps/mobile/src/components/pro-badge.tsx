import { Ionicons } from "@expo/vector-icons";
import { View } from "react-native";

import { Text } from "@/components/ui.tsx";
import { useTheme } from "@/lib/theme.tsx";

/** A small "PRO" tag with a lock, beside anything Basic can't open. */
export function ProBadge({ small }: { small?: boolean }) {
  const { c, space } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: small ? space[1] + 2 : space[2],
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: c.accentSoft,
      }}
      accessibilityLabel="Pro"
    >
      <Ionicons name="lock-closed" size={small ? 10 : 12} color={c.onAccentSoft} />
      <Text variant="label" weight="bold" color={c.onAccentSoft}>
        PRO
      </Text>
    </View>
  );
}
