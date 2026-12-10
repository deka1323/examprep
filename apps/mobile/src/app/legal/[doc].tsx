import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";

import { PageHeader } from "@/components/page-header.tsx";
import { Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useTheme } from "@/lib/theme.tsx";
import { LEGAL_DOCS, LEGAL_UPDATED, type LegalId } from "@examprep/shared/legal";

/** One legal page, from the same text as the public web page (in English). */
export default function LegalDocScreen() {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const { doc: id } = useLocalSearchParams<{ doc: string }>();
  const doc = Object.hasOwn(LEGAL_DOCS, id) ? LEGAL_DOCS[id as LegalId] : null;
  if (!doc)
    return (
      <Screen>
        <PageHeader title={t("legalTitle")} />
        <Message title={t("somethingWrong")} />
      </Screen>
    );
  return (
    <Screen>
      <PageHeader
        title={doc.title}
        subtitle={t("legalUpdated", {
          date: new Date(`${LEGAL_UPDATED}T00:00:00Z`).toLocaleDateString(
            lang === "as" ? "as-IN" : "en-IN",
            {
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            },
          ),
        })}
      />
      {doc.sections.map((section, i) => (
        <View key={i} style={{ gap: space[2] }}>
          {section.heading ? (
            <Text variant="heading" weight="bold">
              {section.heading}
            </Text>
          ) : null}
          {section.body.map((p, j) =>
            p.startsWith("• ") ? (
              <Row key={j} style={{ alignItems: "flex-start", gap: space[2] }}>
                <Text color={c.textMuted}>•</Text>
                <Text style={{ flex: 1 }}>{p.slice(2)}</Text>
              </Row>
            ) : (
              <Text key={j}>{p}</Text>
            ),
          )}
        </View>
      ))}
      <View style={{ height: space[6] }} />
    </Screen>
  );
}
