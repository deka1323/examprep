import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from "@expo-google-fonts/inter";
import {
  NotoSansBengali_400Regular,
  NotoSansBengali_500Medium,
  NotoSansBengali_600SemiBold,
  NotoSansBengali_700Bold,
} from "@expo-google-fonts/noto-sans-bengali";
import { QueryClient, focusManager, onlineManager } from "@tanstack/react-query";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ApiError, ensureSession, Offline } from "@/lib/api.ts";
import { Intro } from "@/components/intro.tsx";
import { ProSheet } from "@/components/pro-sheet.tsx";
import { SignupSheet } from "@/components/signup.tsx";
import { UpdatePrompts, UpdateRequired } from "@/components/updates.tsx";
import { sendAttribution, startBilling } from "@/lib/billing.ts";
import { storage } from "@/lib/storage.ts";
import { flushFitness } from "@/lib/fitness.ts";
import { flushOutbox } from "@/lib/outbox.ts";
// Defines the background location task at load time, as the task manager requires.
import "@/lib/tracker.ts";
import { useTheme } from "@/lib/theme.tsx";
import { checkForUpdates, useUpdates } from "@/lib/updates.ts";

SplashScreen.preventAutoHideAsync().catch(() => undefined);

const DAY_MS = 24 * 60 * 60 * 1000;

// Screens keep their last data on the phone, so home, practice and progress still show when
// there is no connection (and open instantly on the next launch).
const persister = createSyncStoragePersister({
  storage: {
    getItem: (key) => storage.getString(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => {
      storage.remove(key);
    },
  },
  key: "query-cache",
  throttleTime: 2000,
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 7 * DAY_MS,
      // No retries for "no connection" (screens show their offline state at once) or for
      // answers the server means (4xx: not found, not allowed, choose your place…).
      retry: (count, error) =>
        !(error instanceof Offline) &&
        !(error instanceof ApiError && error.status < 500) &&
        count < 2,
    },
  },
});

// Refetch when the app comes back to the foreground, and send any answers waiting offline.
AppState.addEventListener("change", (state) => {
  if (Platform.OS !== "web") focusManager.setFocused(state === "active");
  if (state === "active") {
    flushOutbox().catch(() => undefined);
    flushFitness().catch(() => undefined);
    checkForUpdates().catch(() => undefined);
  }
});
onlineManager.setOnline(true);

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    NotoSansBengali_400Regular,
    NotoSansBengali_500Medium,
    NotoSansBengali_600SemiBold,
    NotoSansBengali_700Bold,
  });
  const [sessionReady, setSessionReady] = useState(false);
  // The animated opening screen, on every cold start (not when coming back from the background).
  const [introDone, setIntroDone] = useState(false);
  const theme = useTheme();
  const blocked = useUpdates((s) => s.blocked);

  useEffect(() => {
    // A session for this install (anonymous until the student signs in). Offline on the very
    // first launch is fine: screens retry once there is a connection.
    ensureSession()
      .then(() => Promise.all([flushOutbox(), flushFitness()]))
      .catch(() => undefined)
      .finally(() => setSessionReady(true));
    // Play purchases: listen for checkouts and send any that were never reported.
    startBilling(queryClient).catch(() => undefined);
    // Releases: "Please update", a newer version to offer, "What's new" after an update.
    checkForUpdates({ force: true }).catch(() => undefined);
    // Where this install came from (a creator's link, a campaign), once.
    ensureSession()
      .then(() => sendAttribution())
      .catch(() => undefined);
  }, []);

  // The native splash is a plain background in the intro's colour; the intro takes over as soon
  // as its fonts are in, and plays while the session loads underneath.
  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {sessionReady ? (
          <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{ persister, maxAge: 7 * DAY_MS }}
          >
            <StatusBar style={theme.name === "dark" ? "light" : "dark"} />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: theme.c.background },
                animation: "slide_from_right",
              }}
            >
              <Stack.Screen
                name="practice-setup"
                options={{ presentation: "modal", animation: "slide_from_bottom" }}
              />
              <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
              <Stack.Screen name="onboarding" options={{ animation: "fade" }} />
              <Stack.Screen name="session" options={{ gestureEnabled: false }} />
              <Stack.Screen name="result" options={{ gestureEnabled: false }} />
              <Stack.Screen
                name="run"
                options={{ gestureEnabled: false, animation: "slide_from_bottom" }}
              />
              <Stack.Screen name="run-summary" options={{ gestureEnabled: false }} />
              <Stack.Screen
                name="leaderboard"
                options={{ presentation: "modal", animation: "slide_from_bottom" }}
              />
              <Stack.Screen
                name="plans"
                options={{ presentation: "modal", animation: "slide_from_bottom" }}
              />
              <Stack.Screen
                name="signup-required"
                options={{ presentation: "modal", animation: "slide_from_bottom" }}
              />
            </Stack>
            <ProSheet />
            <SignupSheet />
            {/* Over the navigator (kept mounted, so nothing navigates into a missing root). */}
            {blocked ? (
              <View style={StyleSheet.absoluteFill}>
                <UpdateRequired />
              </View>
            ) : (
              <UpdatePrompts />
            )}
          </PersistQueryClientProvider>
        ) : null}
        {introDone ? null : <Intro ready={sessionReady} onDone={() => setIntroDone(true)} />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
