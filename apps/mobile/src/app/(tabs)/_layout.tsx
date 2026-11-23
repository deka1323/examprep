import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";

import { useT } from "@/i18n/index.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

/** Bottom tabs with icon and label: Home, Practice, Tests, Compete, Me. */
export default function TabsLayout() {
  const { c } = useTheme();
  const { t, lang } = useT();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: {
          backgroundColor: c.surface,
          borderTopColor: c.border,
          height: 64,
          paddingBottom: 8,
        },
        tabBarLabelStyle: { fontFamily: fontFamily[lang].semibold, fontSize: 12 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t("tabHome"),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="home-outline" color={color as string} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="practice"
        options={{
          title: t("tabPractice"),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="book-outline" color={color as string} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="tests"
        options={{
          title: t("tabTests"),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="document-text-outline" color={color as string} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="compete"
        options={{
          title: t("tabCompete"),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="trophy-outline" color={color as string} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="me"
        options={{
          title: t("tabMe"),
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-circle-outline" color={color as string} size={size} />
          ),
        }}
      />
    </Tabs>
  );
}
