import { Ionicons } from "@expo/vector-icons";
import { clock, decodePolyline, pace } from "@examprep/shared/track";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { RouteMap } from "@/components/route-map.tsx";
import { Button, Card, Chip, Loading, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { km } from "@/lib/fitness.ts";
import { useTheme } from "@/lib/theme.tsx";
import { lastWorkout } from "@/lib/tracker.ts";
import type { ActivityDetail, Feel } from "@/lib/types.ts";

const FEELS: Feel[] = ["EASY", "GOOD", "HARD", "TOO_HARD"];

/** After a workout (or opened from history): route, numbers, splits, bests and milestones. */
export default function RunSummary() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const local = useMemo(() => (id ? null : lastWorkout()), [id]);
  const remote = useQuery({
    queryKey: ["activity", id],
    queryFn: () => api<ActivityDetail>(`/fitness/activities/${id}`),
    enabled: Boolean(id),
  });
  const savedId = id ?? local?.saved?.id ?? null;
  const [feel, setFeel] = useState<Feel | null>(null);
  const [width, setWidth] = useState(360);

  useEffect(() => {
    if (remote.data?.feel) setFeel(remote.data.feel);
  }, [remote.data?.feel]);
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["fitness"] });
  }, [queryClient]);

  const polyline = remote.data?.polyline;
  const points = useMemo(
    () => (polyline ? decodePolyline(polyline) : (local?.points ?? [])),
    [polyline, local],
  );

  if (id && remote.isPending) return <Loading />;
  const a = remote.data;
  const kind = a?.kind ?? local?.kind ?? "RUN";
  const distanceM = a?.distanceM ?? local?.distanceM ?? 0;
  const movingSeconds = a?.movingSeconds ?? local?.movingSeconds ?? 0;
  const splits = a?.splits ?? local?.splits ?? [];
  const efforts = a?.bestEfforts ?? local?.bestEfforts ?? {};
  const flagged = a?.flagged ?? local?.saved?.flagged ?? false;
  const milestones = local?.result?.milestones ?? [];
  const startedAt = new Date(a?.startedAt ?? local?.startedAt ?? Date.now());
  const fastestSplit = Math.min(...(splits.length ? splits : [1]));

  async function chooseFeel(next: Feel) {
    setFeel(next);
    if (savedId)
      await api(`/fitness/activities/${savedId}`, { method: "PATCH", body: { feel: next } }).catch(
        () => undefined,
      );
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      <ScrollView contentContainerStyle={{ paddingBottom: space[6] }}>
        <View
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={{ height: points.length > 1 ? 230 : 0, backgroundColor: c.surfaceMuted }}
        >
          <RouteMap points={points} width={width} height={230} />
        </View>
        <View style={{ padding: space[4], gap: space[4] }}>
          <View style={{ gap: 2 }}>
            <Text variant="caption" color={c.textMuted}>
              {startedAt.toLocaleString()}
            </Text>
            <Text variant="title" weight="bold">
              {t(`kind${kind}` as Key)}
            </Text>
          </View>

          <Card style={{ flexDirection: "row", gap: 0 }}>
            {[
              { v: km(distanceM), l: t("runKm") },
              { v: clock(movingSeconds), l: t("runTime") },
              { v: pace(movingSeconds, distanceM), l: t("sumAvgPace") },
            ].map((s) => (
              <View key={s.l} style={{ flex: 1, gap: 2 }}>
                <Text weight="bold" style={{ fontSize: 22, fontVariant: ["tabular-nums"] }}>
                  {s.v}
                </Text>
                <Text variant="caption" color={c.textMuted}>
                  {s.l}
                </Text>
              </View>
            ))}
          </Card>

          {flagged ? (
            <Card style={{ backgroundColor: c.cautionSurface, borderColor: c.cautionSurface }}>
              <Text variant="caption" color={c.caution}>
                {t("sumFlagged")}
              </Text>
            </Card>
          ) : null}

          {milestones.map((code) => (
            <Card
              key={code}
              style={{ backgroundColor: c.cautionSurface, borderColor: c.cautionSurface }}
            >
              <Row>
                <Ionicons name="ribbon-outline" size={26} color={c.caution} />
                <Text weight="bold" color={c.caution} style={{ flex: 1 }}>
                  {t("sumMilestone", { name: t(`ms${code}` as Key) })}
                </Text>
              </Row>
            </Card>
          ))}

          {Object.keys(efforts).length ? (
            <Row style={{ flexWrap: "wrap" }}>
              {Object.entries(efforts).map(([d, s]) => (
                <Chip
                  key={d}
                  label={`${d} m · ${clock(s)}`}
                  tone={d === "1600" ? "good" : "neutral"}
                />
              ))}
            </Row>
          ) : null}

          {splits.length ? (
            <Card>
              <Text weight="bold">{t("sumSplits")}</Text>
              {splits.map((s, i) => (
                <Row key={i} style={{ minHeight: 34 }}>
                  <Text variant="caption" color={c.textMuted} style={{ width: 44 }}>
                    {`${i + 1} km`}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <View
                      style={{
                        height: 10,
                        borderRadius: radius.pill,
                        backgroundColor: c.accent,
                        width: `${Math.max(15, (fastestSplit / s) * 100)}%`,
                      }}
                    />
                  </View>
                  <Text
                    weight="bold"
                    style={{ width: 56, textAlign: "right", fontVariant: ["tabular-nums"] }}
                  >
                    {clock(s)}
                  </Text>
                </Row>
              ))}
            </Card>
          ) : null}

          <View style={{ gap: space[2] }}>
            <Text weight="bold">{t("sumFeel")}</Text>
            <Row style={{ flexWrap: "wrap" }}>
              {FEELS.map((f) => (
                <Chip
                  key={f}
                  label={t(`feel${f}`)}
                  selected={feel === f}
                  onPress={() => void chooseFeel(f)}
                />
              ))}
            </Row>
          </View>

          {!savedId ? (
            <Text variant="caption" color={c.textMuted}>
              {t("sumQueued")}
            </Text>
          ) : null}
        </View>
      </ScrollView>
      <Row
        style={{
          padding: space[4],
          borderTopWidth: 1,
          borderTopColor: c.border,
          backgroundColor: c.surface,
        }}
      >
        {id ? (
          <Button
            title={t("sumDelete")}
            variant="secondary"
            onPress={async () => {
              await api(`/fitness/activities/${id}`, { method: "DELETE" }).catch(() => undefined);
              await queryClient.invalidateQueries({ queryKey: ["fitness"] });
              router.back();
            }}
          />
        ) : null}
        <Button title={t("sumDone")} style={{ flex: 1 }} onPress={() => router.back()} />
      </Row>
    </SafeAreaView>
  );
}
