import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";

import {
  Button,
  Card,
  Chip,
  IconButton,
  Loading,
  Message,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { ExamCycle } from "@/lib/types.ts";

export default function ExamInfo() {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const { paperId } = useLocalSearchParams<{ paperId: string }>();
  const info = useQuery({
    queryKey: ["exam-info", paperId],
    queryFn: () => api<ExamCycle[]>(`/papers/${paperId}/exam-info`),
  });
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "as" ? "as-IN" : "en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold">
          {t("examInfoTitle")}
        </Text>
      </Row>
      {info.isPending ? <Loading /> : null}
      {info.data?.length === 0 ? <Message title={t("noDates")} icon="calendar-outline" /> : null}
      {info.data?.map((cycle) => (
        <Card key={cycle.id}>
          <Row style={{ justifyContent: "space-between" }}>
            <Text variant="heading" weight="semibold">
              {cycle.label}
            </Text>
            {cycle.vacancies ? <Chip label={t("vacancies", { n: cycle.vacancies })} /> : null}
          </Row>
          {cycle.events.map((event) => (
            <Row key={event.id} style={{ alignItems: "flex-start", paddingVertical: space[1] }}>
              <Ionicons
                name="ellipse"
                size={10}
                color={event.isTentative ? c.textMuted : c.accent}
                style={{ marginTop: 8 }}
              />
              <View style={{ flex: 1 }}>
                <Text weight="medium">
                  {(lang === "as" ? event.titleAs : event.titleEn) ?? event.titleEn ?? event.type}
                </Text>
                <Text variant="caption" color={c.textMuted}>
                  {date(event.startsAt)}
                  {event.endsAt ? ` – ${date(event.endsAt)}` : ""}
                  {event.isTentative ? ` · ${t("tentative")}` : ""}
                </Text>
              </View>
              {event.linkUrl ? (
                <IconButton
                  icon="open-outline"
                  label={event.linkUrl}
                  onPress={() => Linking.openURL(event.linkUrl!)}
                />
              ) : null}
            </Row>
          ))}
          {cycle.officialUrl ? (
            <Button
              title={t("officialSite")}
              variant="secondary"
              icon="globe-outline"
              onPress={() => Linking.openURL(cycle.officialUrl!)}
            />
          ) : null}
          {cycle.notificationUrl ? (
            <Button
              title={t("notification")}
              variant="ghost"
              icon="document-text-outline"
              onPress={() => Linking.openURL(cycle.notificationUrl!)}
            />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
