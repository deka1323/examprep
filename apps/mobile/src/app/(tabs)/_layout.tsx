import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useEffect, type ComponentProps } from "react";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { haptic } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

type IconName = ComponentProps<typeof Ionicons>["name"];

/**
 * The tab icon: outline when idle; filled on a soft accent pill when current. Becoming current,
 * the pill widens in and the icon gives a small bounce.
 */
function TabIcon({ name, focused }: { name: string; focused: boolean }) {
  const { c, radius, motion } = useTheme();
  const reduced = useReducedMotion();
  const pill = useSharedValue(focused ? 1 : 0);
  const bounce = useSharedValue(1);
  useEffect(() => {
    pill.value = reduced ? (focused ? 1 : 0) : withSpring(focused ? 1 : 0, motion.spring);
    if (focused && !reduced)
      bounce.value = withSequence(
        withTiming(1.18, { duration: 110 }),
        withSpring(1, motion.spring),
      );
  }, [focused, reduced, pill, bounce, motion.spring]);
  const pillStyle = useAnimatedStyle(() => ({
    opacity: pill.value,
    transform: [{ scaleX: 0.5 + pill.value * 0.5 }],
  }));
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: bounce.value }] }));
  return (
    <Animated.View
      style={{ width: 56, height: 32, alignItems: "center", justifyContent: "center" }}
    >
      <Animated.View
        style={[
          {
            position: "absolute",
            width: 56,
            height: 32,
            borderRadius: radius.pill,
            backgroundColor: c.accentSoft,
          },
          pillStyle,
        ]}
      />
      <Animated.View style={iconStyle}>
        <Ionicons
          name={(focused ? name : `${name}-outline`) as IconName}
          size={23}
          color={focused ? c.onAccentSoft : c.textMuted}
        />
      </Animated.View>
    </Animated.View>
  );
}

const TABS = [
  { name: "index", label: "tabHome", icon: "home" },
  { name: "tests", label: "tabTests", icon: "clipboard" },
  { name: "notes", label: "tabNotes", icon: "book" },
  { name: "fitness", label: "tabFitness", icon: "fitness" },
  { name: "me", label: "tabMe", icon: "person-circle" },
] as const;

/**
 * Five tabs: Home (every feature, one tap away), Tests (mocks and previous papers), Notes,
 * Fitness (running and the physical test), Me.
 * Pages slide sideways when switching tabs.
 */
export default function TabsLayout() {
  const { c, shadow } = useTheme();
  const { t, lang } = useT();
  const reduced = useReducedMotion();
  return (
    <Tabs
      screenListeners={{ tabPress: () => haptic("selection") }}
      screenOptions={{
        headerShown: false,
        animation: reduced ? "none" : "shift",
        sceneStyle: { backgroundColor: c.background },
        tabBarActiveTintColor: c.onAccentSoft,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: {
          backgroundColor: c.surface,
          borderTopWidth: 0,
          height: 72,
          paddingTop: 8,
          paddingBottom: 10,
          boxShadow: shadow.lg,
        },
        tabBarLabelStyle: { fontFamily: fontFamily[lang].semibold, fontSize: 12, marginTop: 4 },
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
