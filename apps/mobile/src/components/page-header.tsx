import { router } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";

import { useT } from "@/i18n/index.ts";
import { useTheme } from "@/lib/theme.tsx";

import { IconButton, Text } from "./ui.tsx";

/** The top of a pushed screen: back, a big title (and a line under it), and an optional action. */
export function PageHeader({
  title,
  subtitle,
  right,
  back = true,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  back?: boolean;
}) {
  const { c, space } = useTheme();
  const { t } = useT();
  return (
    <View style={{ gap: space[1] }}>
      {back ? (
        <View style={{ flexDirection: "row", alignItems: "center", marginLeft: -space[3] }}>
          <IconButton
            icon="chevron-back"
            label={t("close")}
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          />
          <View style={{ flex: 1 }} />
          {right}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title" weight="bold">
            {title}
          </Text>
          {subtitle ? <Text color={c.textMuted}>{subtitle}</Text> : null}
        </View>
        {back ? null : right}
      </View>
    </View>
  );
}
