import { Ionicons } from "@expo/vector-icons";
import { clock, pace } from "@examprep/shared/track";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LocationNotice } from "@/components/location-notice.tsx";
import { Button, Chip, IconButton, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { km } from "@/lib/fitness.ts";
import { useTheme } from "@/lib/theme.tsx";
import {
  answerScreenOffNotice,
  resumeTracking,
  screenOffNotice,
  useWorkout,
} from "@/lib/tracker.ts";
import type { ActivityKind } from "@/lib/types.ts";

const KINDS: ActivityKind[] = ["RUN", "WALK", "CYCLE"];
const TRACK_DISTANCES = [400, 800, 1600, 2400, 5000];

/**
 * The live workout: huge numbers readable mid-stride, controls in thumb reach. GPS keeps going
 * with the screen off when allowed; otherwise this screen stays awake. No map while moving
 * (battery): the route is drawn on the summary.
 */
export default function RunScreen() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const params = useLocalSearchParams<{ kind?: ActivityKind }>();
  const current = useWorkout((s) => s.current);
  const gps = useWorkout((s) => s.gps);
  const error = useWorkout((s) => s.error);
  const { start, pause, resume, finish, discard } = useWorkout.getState();
  const [kind, setKind] = useState<ActivityKind>(params.kind ?? "RUN");
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [tooShort, setTooShort] = useState(false);
  const [notice, setNotice] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [typed, setTyped] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    void resumeTracking();
    void screenOffNotice().then((state) => setDeclined(state === "declined"));
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Without background location the screen must stay on to keep measuring.
  const keepAwake = current && current.mode !== "background";
  useEffect(() => {
    if (!keepAwake) return;
    activateKeepAwakeAsync("workout").catch(() => undefined);
    return () => void deactivateKeepAwake("workout").catch(() => undefined);
  }, [keepAwake]);

  /** Start with GPS: first the notice about location with the screen off, if it's still needed. */
  async function beginGps() {
    if ((await screenOffNotice()) === "ask") setNotice(true);
    else await begin("gps");
  }

  async function answerNotice(accepted: boolean) {
    setNotice(false);
    answerScreenOffNotice(accepted);
    setDeclined(!accepted);
    await begin("gps", accepted);
  }

  async function begin(mode: "gps" | "stopwatch", askBackground = false) {
    setStarting(true);
    setTooShort(false);
    try {
      await start(kind, mode, askBackground);
    } finally {
      setStarting(false);
    }
  }

  async function end() {
    setFinishing(true);
    try {
      const typedM = Number.parseInt(typed, 10);
      const done = await finish(Number.isFinite(typedM) ? typedM : undefined);
      if (!done) {
        setTooShort(true);
        return;
      }
      router.replace("/run-summary");
    } finally {
      setFinishing(false);
    }
  }

  if (!current) {
    return (
      <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.surface }}>
        <Row style={{ paddingHorizontal: space[2] }}>
          <IconButton icon="close" label={t("close")} onPress={() => router.back()} />
        </Row>
        <View style={{ flex: 1, padding: space[5], gap: space[5], justifyContent: "center" }}>
          <Row style={{ justifyContent: "center" }}>
            {KINDS.map((k) => (
              <Chip
                key={k}
                label={t(`kind${k}`)}
                selected={kind === k}
                onPress={() => setKind(k)}
              />
            ))}
          </Row>
          {tooShort ? (
            <Text color={c.caution} style={{ textAlign: "center" }}>
              {t("runTooShort")}
            </Text>
          ) : null}
          {error ? (
            <View style={{ gap: space[2], alignItems: "center" }}>
              <Text color={c.wrong} style={{ textAlign: "center" }}>
                {error}
              </Text>
              <Button
                title={t("runOpenSettings")}
                variant="secondary"
                onPress={() => Linking.openSettings()}
              />
            </View>
          ) : null}
          <Pressable
            onPress={() => void beginGps()}
            disabled={starting}
            accessibilityRole="button"
            accessibilityLabel={t("runStart")}
            style={({ pressed }) => ({
              alignSelf: "center",
              width: 160,
              height: 160,
              borderRadius: 80,
              backgroundColor: c.correct,
              opacity: pressed || starting ? 0.8 : 1,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <Text weight="bold" color={c.surface} style={{ fontSize: 26 }}>
              {t("runStart")}
            </Text>
          </Pressable>
          <Button
            title={t("runStopwatch")}
            variant="ghost"
            icon="stopwatch-outline"
            onPress={() => begin("stopwatch")}
          />
          {declined ? (
            <Button
              title={t("runNoticeAgain")}
              variant="ghost"
              icon="location-outline"
              onPress={() => setNotice(true)}
            />
          ) : null}
          <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
            {t("runBatteryTip")}
          </Text>
        </View>
        <LocationNotice
          visible={notice}
          onAnswer={(accepted) => void answerNotice(accepted)}
          onClose={() => setNotice(false)}
        />
      </SafeAreaView>
    );
  }

  const paused = current.status === "paused";
  const pausedMs = current.pausedMs + (current.pausedAt ? now - current.pausedAt : 0);
  const elapsed = Math.max(0, (now - current.startedAt - pausedMs) / 1000);
  const stopwatch = current.mode === "stopwatch";
  const moving = current.track.movingMs / 1000;
  const distance = current.track.distanceM;
  const gpsLabel = {
    searching: t("runGpsSearching"),
    good: t("runGpsGood"),
    weak: t("runGpsWeak"),
  }[gps];
  const gpsColor = { searching: c.textMuted, good: c.correct, weak: c.caution }[gps];

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.surface }}>
      <Row style={{ paddingHorizontal: space[4], minHeight: 52, justifyContent: "space-between" }}>
        {stopwatch ? (
          <Text variant="caption" weight="semibold" color={c.textMuted}>
            {t("runStopwatch")}
          </Text>
        ) : (
          <Row style={{ gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: gpsColor }} />
            <Text variant="caption" weight="semibold" color={gpsColor}>
              {gpsLabel}
            </Text>
          </Row>
        )}
        <Text weight="bold">{t(`kind${current.kind}`)}</Text>
        <View style={{ width: 60 }} />
      </Row>

      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space[1] }}>
        {stopwatch ? (
          <>
            <Text
              weight="bold"
              style={{ fontSize: 84, lineHeight: 92, fontVariant: ["tabular-nums"] }}
            >
              {clock(elapsed)}
            </Text>
            <Text color={c.textMuted}>{t("runTime")}</Text>
          </>
        ) : (
          <>
            <Text
              weight="bold"
              color={paused ? c.textMuted : c.text}
              style={{ fontSize: 92, lineHeight: 100, fontVariant: ["tabular-nums"] }}
            >
              {km(distance)}
            </Text>
            <Text color={c.textMuted}>{t("runKm")}</Text>
          </>
        )}
        {paused || current.track.autoPaused ? (
          <View
            style={{
              marginTop: space[2],
              backgroundColor: c.cautionSurface,
              borderRadius: radius.pill,
              paddingHorizontal: space[3],
              paddingVertical: 4,
            }}
          >
            <Text variant="caption" weight="bold" color={c.caution}>
              {paused ? t("runPaused") : t("runAutoPaused")}
            </Text>
          </View>
        ) : null}
      </View>

      {!stopwatch ? (
        <Row
          style={{
            marginHorizontal: space[4],
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: c.border,
            gap: 0,
          }}
        >
          {[
            { value: clock(moving || elapsed), label: t("runTime") },
            { value: pace(moving, distance), label: t("runPace") },
            {
              value: moving > 0 ? ((distance / moving) * 3.6).toFixed(1) : "0.0",
              label: t("runSpeed"),
            },
          ].map((stat, i) => (
            <View
              key={stat.label}
              style={{
                flex: 1,
                alignItems: "center",
                paddingVertical: space[4],
                borderLeftWidth: i ? 1 : 0,
                borderColor: c.border,
              }}
            >
              <Text
                weight="bold"
                style={{ fontSize: 28, lineHeight: 34, fontVariant: ["tabular-nums"] }}
              >
                {stat.value}
              </Text>
              <Text variant="caption" weight="semibold" color={c.textMuted}>
                {stat.label}
              </Text>
            </View>
          ))}
        </Row>
      ) : (
        <View style={{ paddingHorizontal: space[4], gap: space[2] }}>
          <Text variant="caption" weight="semibold" color={c.textMuted}>
            {t("runDistance")}
          </Text>
          <Row style={{ flexWrap: "wrap" }}>
            {TRACK_DISTANCES.map((d) => (
              <Chip
                key={d}
                label={`${d} m`}
                selected={typed === String(d)}
                onPress={() => setTyped(String(d))}
              />
            ))}
          </Row>
          <TextInput
            value={typed}
            onChangeText={(v) => setTyped(v.replace(/\D/g, "").slice(0, 6))}
            keyboardType="number-pad"
            accessibilityLabel={t("runDistance")}
            placeholder="1600"
            placeholderTextColor={c.textMuted}
            style={{
              minHeight: 48,
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: radius.md,
              paddingHorizontal: space[3],
              color: c.text,
              fontSize: 18,
            }}
          />
        </View>
      )}

      <Text
        variant="caption"
        color={c.textMuted}
        style={{ textAlign: "center", padding: space[3] }}
      >
        {current.mode === "background" ? t("runScreenOff") : stopwatch ? "" : t("runScreenOn")}
      </Text>
      {tooShort ? (
        <Text variant="caption" color={c.caution} style={{ textAlign: "center" }}>
          {t("runTooShort")}
        </Text>
      ) : null}

      <Row
        style={{
          justifyContent: "center",
          gap: space[6],
          paddingBottom: space[6],
          paddingTop: space[2],
        }}
      >
        {paused ? (
          <>
            <Button
              title={t("runDiscard")}
              variant="secondary"
              onPress={() => void discard().then(() => router.back())}
            />
            <Button title={t("runResume")} icon="play" onPress={resume} />
            <Button title={t("runFinish")} variant="secondary" loading={finishing} onPress={end} />
          </>
        ) : (
          <Pressable
            onPress={pause}
            accessibilityRole="button"
            accessibilityLabel={t("runPause")}
            style={({ pressed }) => ({
              width: 88,
              height: 88,
              borderRadius: 44,
              backgroundColor: c.text,
              opacity: pressed ? 0.85 : 1,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <Ionicons name="pause" size={36} color={c.surface} />
          </Pressable>
        )}
      </Row>
    </SafeAreaView>
  );
}
