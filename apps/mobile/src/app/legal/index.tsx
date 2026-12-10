import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { View } from "react-native";

import { PageHeader } from "@/components/page-header.tsx";
import { Card, PressableScale, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useTheme } from "@/lib/theme.tsx";
import { LEGAL_DOCS, LEGAL_ORDER, OPERATOR } from "@examprep/shared/legal";

/** About & legal: questions and answers, the policies, and how to reach us. */
export default function LegalIndex() {
  const { c, space } = useTheme();
  const { t } = useT();
  return (
    <Screen>
      <PageHeader title={t("legalTitle")} />
      <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
        {LEGAL_ORDER.map((id, i) => (
          <PressableScale
            key={id}
            onPress={() => router.push({ pathname: "/legal/[doc]", params: { doc: id } })}
            accessibilityRole="button"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space[3],
              padding: space[4],
              borderTopWidth: i ? 1 : 0,
              borderColor: c.border,
            }}
            pressedStyle={{ backgroundColor: c.surfaceMuted }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="semibold">{LEGAL_DOCS[id].title}</Text>
              <Text variant="caption" color={c.textMuted}>
                {LEGAL_DOCS[id].summary}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
          </PressableScale>
        ))}
      </Card>
      <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
        {`${OPERATOR.app} · ${OPERATOR.name}, ${OPERATOR.city}`}
      </Text>
    </Screen>
  );
}
