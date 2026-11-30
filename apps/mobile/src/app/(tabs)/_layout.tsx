import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { haptic } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** The tab icon: outline when idle; filled on a soft accent pill when it is the current tab. */
function TabIcon({ name, focused }: { name: string; focused: boolean }) {
  const { c, radius } = useTheme();
  return (
    <View
      style={{
        width: 56,
        height: 30,
        borderRadius: radius.pill,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: focused ? c.accentSoft : "transparent",
      }}
    >
      <Ionicons
        name={(focused ? name : `${name}-outline`) as IconName}
        size={22}
        color={focused ? c.onAccentSoft : c.textMuted}
      />
    </View>
  );
}

const TABS = [
  { name: "index", label: "tabHome", icon: "home" },
  { name: "study", label: "tabStudy", icon: "book" },
  { name: "compete", label: "tabCompete", icon: "trophy" },
  { name: "fitness", label: "tabFitness", icon: "pulse" },
  { name: "me", label: "tabMe", icon: "person-circle" },
] as const;

/** Bottom tabs with icon and label: Home (the feed), Study, Compete, Fitness, Me. */
export default function TabsLayout() {
  const { c, shadow } = useTheme();
  const { t, lang } = useT();
  return (
    <Tabs
      screenListeners={{ tabPress: () => haptic("selection") }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.onAccentSoft,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: {
          backgroundColor: c.surface,
          borderTopWidth: 0,
          height: 70,
          paddingTop: 6,
          paddingBottom: 10,
          boxShadow: shadow.lg,
        },
        tabBarLabelStyle: { fontFamily: fontFamily[lang].semibold, fontSize: 12, marginTop: 2 },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.label),
            tabBarIcon: ({ focused }) => <TabIcon name={tab.icon} focused={focused} />,
          }}
        />
      ))}
    </Tabs>
  );
}
