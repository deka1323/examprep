import { readingScale } from "@examprep/ui-tokens";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button, Card, Chip, IconButton, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { readPack, refreshPack, remaining } from "@/lib/pack.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { clampScale, useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { ReadingTheme } from "@/lib/types.ts";

const THEMES: ReadingTheme[] = ["SYSTEM", "LIGHT", "DARK", "SEPIA"];
const GOALS = [10, 20, 30, 50, 100];
const PACK_SIZES = [50, 150, 300];

export default function SettingsScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const s = useSettings();
  const paperId = usePrimaryPaper();
  const [saved, setSaved] = useState(() => (paperId ? remaining(readPack(paperId)) : 0));
  const [updating, setUpdating] = useState(false);

  const section = (title: string, body: React.ReactNode) => (
    <Card>
      <Text variant="label" weight="semibold" color={c.textMuted}>
        {title}
      </Text>
      {body}
    </Card>
  );

  return (
    <Screen edges={["top", "bottom"]}>
      <Row style={{ marginTop: space[1] }}>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold">
          {t("settings")}
        </Text>
      </Row>
      {section(
        t("appLanguage"),
        <Row>
          <Chip
            label="অসমীয়া"
            selected={s.appLanguage === "as"}
            onPress={() => s.update({ appLanguage: "as" })}
          />
          <Chip
            label="English"
            selected={s.appLanguage === "en"}
            onPress={() => s.update({ appLanguage: "en" })}
          />
        </Row>,
      )}
      {section(
        t("questionLanguage"),
        <View style={{ gap: space[2] }}>
          <Row>
            <Chip
              label="অসমীয়া"
              selected={s.questionLanguage === "as"}
              onPress={() => s.update({ questionLanguage: "as" })}
            />
            <Chip
              label="English"
              selected={s.questionLanguage === "en"}
              onPress={() => s.update({ questionLanguage: "en" })}
            />
          </Row>
          <Pressable
            onPress={() => s.update({ showBilingual: !s.showBilingual })}
            accessibilityRole="switch"
            accessibilityState={{ checked: s.showBilingual }}
          >
            <Row style={{ minHeight: 48 }}>
              <Text style={{ flex: 1 }}>{t("showBoth")}</Text>
              <Chip label={s.showBilingual ? "✓" : "–"} selected={s.showBilingual} />
            </Row>
          </Pressable>
        </View>,
      )}
      {section(
        t("readingSize"),
        <Row>
          <IconButton
            icon="remove"
            label={t("textSmaller")}
            onPress={() => s.update({ fontScale: clampScale(s.fontScale - readingScale.step) })}
          />
          <Text variant="questionStem" style={{ flex: 1, textAlign: "center" }}>
            {s.appLanguage === "as" ? "অসমীয়া Aa" : "Aa অসমীয়া"}
          </Text>
          <IconButton
            icon="add"
            label={t("textLarger")}
            onPress={() => s.update({ fontScale: clampScale(s.fontScale + readingScale.step) })}
          />
        </Row>,
      )}
      {section(
        t("theme"),
        <Row style={{ flexWrap: "wrap" }}>
          {THEMES.map((theme) => (
            <Chip
              key={theme}
              label={t(`theme${theme}` as Key)}
              selected={s.theme === theme}
              onPress={() => s.update({ theme })}
            />
          ))}
        </Row>,
      )}
      {section(
        t("dailyGoal"),
        <Row style={{ flexWrap: "wrap" }}>
          {GOALS.map((n) => (
            <Chip
              key={n}
              label={t("goalQuestions", { n })}
              selected={s.dailyGoal === n}
              onPress={() => s.update({ dailyGoal: n })}
            />
          ))}
        </Row>,
      )}
      {section(
        t("offlineQuestions"),
        <View style={{ gap: space[2] }}>
          <Text>{t("offlineAvailable", { n: saved })}</Text>
          <Text variant="caption" color={c.textMuted}>
            {t("packSize")}
          </Text>
          <Row>
            {PACK_SIZES.map((n) => (
              <Chip
                key={n}
                label={String(n)}
                selected={s.packSize === n}
                onPress={() => s.update({ packSize: n })}
              />
            ))}
          </Row>
          {paperId ? (
            <Button
              title={t("updateNow")}
              variant="secondary"
              icon="cloud-download-outline"
              loading={updating}
              onPress={async () => {
                setUpdating(true);
                const pack = await refreshPack(paperId, s.packSize, true);
                setSaved(remaining(pack));
                setUpdating(false);
              }}
            />
          ) : null}
        </View>,
      )}
      {section(
        t("myExam"),
        <Button
          title={t("change")}
          variant="secondary"
          onPress={() => router.push("/onboarding")}
        />,
      )}
    </Screen>
  );
}
