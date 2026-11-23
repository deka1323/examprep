import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable } from "react-native";

import { Button, Card, IconButton, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useTheme } from "@/lib/theme.tsx";

interface Place {
  id: string;
  level: string;
  nameEn: string;
  nameAs: string | null;
}

/** District → block → panchayat → village, saving at whatever level the student stops. */
export default function PlaceScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const queryClient = useQueryClient();
  const [trail, setTrail] = useState<Place[]>([]);
  const [saving, setSaving] = useState(false);
  const parent = trail[trail.length - 1];
  const places = useQuery({
    queryKey: ["locations", parent?.id ?? "root"],
    queryFn: () => api<Place[]>(parent ? `/locations?parentId=${parent.id}` : "/locations"),
  });

  async function choose(place: Place) {
    setSaving(true);
    try {
      await api("/me/profile", { method: "PUT", body: { locationId: place.id } });
      await queryClient.invalidateQueries();
      router.back();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton
          icon="chevron-back"
          label={t("close")}
          onPress={() => (trail.length ? setTrail(trail.slice(0, -1)) : router.back())}
        />
        <Text variant="title" weight="bold">
          {t("placeTitle")}
        </Text>
      </Row>
      <Text color={c.textMuted}>{t("placeHint")}</Text>
      {trail.length ? (
        <Text variant="caption" color={c.textMuted}>
          {trail.map((p) => pick(p)).join(" › ")}
        </Text>
      ) : null}
      {parent ? (
        <Button
          title={t("chooseThis", { name: pick(parent) })}
          loading={saving}
          onPress={() => choose(parent)}
        />
      ) : null}
      {places.isPending ? <Loading /> : null}
      {places.data?.length === 0 && !parent ? (
        <Message title={t("noPlaces")} icon="location-outline" />
      ) : null}
      {places.data?.map((place) => (
        <Card key={place.id} style={{ padding: 0 }}>
          <Pressable
            onPress={() => setTrail([...trail, place])}
            accessibilityRole="button"
            style={({ pressed }) => ({
              padding: space[4],
              backgroundColor: pressed ? c.surfaceMuted : undefined,
            })}
          >
            <Row>
              <Text weight="medium" style={{ flex: 1 }}>
                {pick(place)}
              </Text>
              <Ionicons name="chevron-forward" size={20} color={c.textMuted} />
            </Row>
          </Pressable>
        </Card>
      ))}
    </Screen>
  );
}
