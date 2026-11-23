import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Share, View } from "react-native";

import { Button, Card, Chip, IconButton, Loading, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { GroupView } from "@/lib/types.ts";

/** A study group: who practised most this week, and the code to invite more friends. */
export default function GroupScreen() {
  const { c, space } = useTheme();
  const { t, pick } = useT();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const group = useQuery({
    queryKey: ["group", id],
    queryFn: () => api<GroupView>(`/groups/${id}`),
    staleTime: 0,
  });
  const data = group.data;

  async function leave() {
    await api(`/groups/${id}/leave`, { method: "POST", body: {} });
    await queryClient.invalidateQueries({ queryKey: ["groups"] });
    router.back();
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold" style={{ flex: 1 }} numberOfLines={1}>
          {data?.name ?? t("groupsTitle")}
        </Text>
      </Row>
      {group.isPending ? <Loading /> : null}
      {data ? (
        <>
          <Card style={{ alignItems: "center" }}>
            <Text variant="caption" color={c.textMuted}>
              {t("groupInvite")}
            </Text>
            <Text variant="title" weight="bold" style={{ letterSpacing: 4 }}>
              {data.inviteCode}
            </Text>
            <Button
              title={t("groupShare")}
              variant="secondary"
              icon="share-social-outline"
              onPress={() =>
                Share.share({
                  message: t("groupShareText", { name: data.name, code: data.inviteCode }),
                })
              }
            />
          </Card>
          <Card>
            <Row style={{ justifyContent: "space-between" }}>
              <Text variant="label" weight="semibold" color={c.textMuted}>
                {t("groupThisWeek")}
              </Text>
              <Text variant="caption" color={c.textMuted}>
                {t("groupMembers", { n: data.members.length })}
              </Text>
            </Row>
            {data.members.map((m) => (
              <Row
                key={m.userId}
                style={{
                  minHeight: 52,
                  backgroundColor: m.isMe ? c.surfaceMuted : undefined,
                  borderRadius: 12,
                  paddingHorizontal: space[2],
                }}
              >
                <Text weight="semibold" color={c.textMuted} style={{ width: 28 }}>
                  {String(m.rank)}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text weight={m.isMe ? "bold" : "medium"}>{m.name}</Text>
                  {m.district ? (
                    <Text variant="caption" color={c.textMuted}>
                      {pick(m.district)}
                    </Text>
                  ) : null}
                </View>
                {m.role === "OWNER" ? <Chip label={t("owner")} /> : null}
                <Text weight="semibold">{t("pointsShort", { n: m.weekPoints })}</Text>
              </Row>
            ))}
          </Card>
          <Button title={t("groupLeave")} variant="ghost" onPress={leave} />
        </>
      ) : null}
    </Screen>
  );
}
