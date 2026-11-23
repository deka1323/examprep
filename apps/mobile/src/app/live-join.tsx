import { router } from "expo-router";
import { useState } from "react";
import { TextInput } from "react-native";

import { Button, IconButton, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

export default function LiveJoin() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const [code, setCode] = useState("");
  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold">
          {t("joinLive")}
        </Text>
      </Row>
      <Text color={c.textMuted}>{t("liveCodeHint")}</Text>
      <TextInput
        value={code}
        onChangeText={(v) =>
          setCode(
            v
              .toUpperCase()
              .replace(/[^A-Z0-9]/g, "")
              .slice(0, 6),
          )
        }
        autoCapitalize="characters"
        autoCorrect={false}
        accessibilityLabel={t("liveCode")}
        style={{
          minHeight: 64,
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: radius.md,
          paddingHorizontal: space[4],
          fontSize: 28,
          letterSpacing: 8,
          textAlign: "center",
          color: c.text,
          backgroundColor: c.surface,
          fontFamily: fontFamily.en.bold,
        }}
      />
      <Button
        title={t("liveJoin")}
        disabled={code.length !== 6}
        onPress={() => router.replace({ pathname: "/live", params: { code } })}
      />
    </Screen>
  );
}
