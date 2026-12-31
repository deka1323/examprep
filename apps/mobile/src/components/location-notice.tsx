import { Ionicons } from "@expo/vector-icons";
import { View } from "react-native";

import { Sheet } from "@/components/sheet.tsx";
import { Button, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { useTheme } from "@/lib/theme.tsx";

/**
 * Google Play's "prominent disclosure", shown before Android asks for location.
 * The first paragraph must keep the words "location" and "even when the app is closed or not in
 * use" and name the feature. Only Continue is consent.
 */
export function LocationNotice({
  visible,
  onContinue,
  onClose,
}: {
  visible: boolean;
  onContinue: () => void;
  onClose: () => void;
}) {
  const { c, space } = useTheme();
  const { t } = useT();
  return (
    <Sheet visible={visible} onClose={onClose}>
      <Row style={{ gap: space[3] }}>
        <Ionicons name="location" size={26} color={c.correct} />
        <Text variant="title" style={{ flex: 1 }}>
          {t("runNoticeTitle")}
        </Text>
      </Row>
      <Text>{t("runNoticeBody")}</Text>
      <Text>{t("runNoticeWhen")}</Text>
      <View style={{ gap: space[2], marginTop: space[2] }}>
        <Button title={t("runNoticeYes")} onPress={onContinue} />
        <Button title={t("notNow")} variant="ghost" onPress={onClose} />
      </View>
    </Sheet>
  );
}
