import { useState } from "react";
import { View } from "react-native";

import { Sheet } from "@/components/sheet.tsx";
import { Button, IconBadge, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { APP_BUILD, APP_VERSION } from "@/lib/config.ts";
import { useTheme } from "@/lib/theme.tsx";
import {
  checkForUpdates,
  dismissWhatsNew,
  snoozeUpdate,
  startUpdate,
  useUpdates,
  type ReleaseNotes,
} from "@/lib/updates.ts";

/** In place of the whole app when this build is no longer supported. */
export function UpdateRequired() {
  const { c, space } = useTheme();
  const { t } = useT();
  const [checking, setChecking] = useState(false);
  return (
    <Screen scroll={false} edges={["top", "bottom"]} backdrop="violet">
      <View
        style={{ flex: 1, justifyContent: "center", padding: space[6], gap: space[4] }}
        accessibilityLiveRegion="polite"
      >
        <View style={{ alignItems: "center", gap: space[4] }}>
          <IconBadge icon="cloud-download-outline" tone="accent" size={72} />
          <Text variant="title" weight="bold" style={{ textAlign: "center" }}>
            {t("updateRequiredTitle")}
          </Text>
          <Text color={c.textMuted} style={{ textAlign: "center" }}>
            {t("updateRequiredBody")}
          </Text>
        </View>
        <Button
          title={t("updateOpenStore")}
          icon="logo-google-playstore"
          onPress={() => void startUpdate()}
          style={{ marginTop: space[4] }}
        />
        <Button
          title={t("updateCheckAgain")}
          variant="ghost"
          loading={checking}
          onPress={async () => {
            setChecking(true);
            await checkForUpdates({ force: true });
            setChecking(false);
          }}
        />
        <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
          {t("updateYourVersion", { v: `${APP_VERSION} (${APP_BUILD})` })}
        </Text>
      </View>
    </Screen>
  );
}

/** "What's new" after an update, else "a new version is ready". Mounted once, over the app. */
export function UpdatePrompts() {
  const whatsNew = useUpdates((s) => s.whatsNew);
  const available = useUpdates((s) => s.available);
  if (whatsNew.length) return <WhatsNew releases={whatsNew} />;
  if (available) return <UpdateAvailable version={available.version} />;
  return null;
}

function UpdateAvailable({ version }: { version: string }) {
  const { c } = useTheme();
  const { t } = useT();
  return (
    <Sheet visible onClose={snoozeUpdate}>
      <Row style={{ alignItems: "flex-start" }}>
        <IconBadge icon="sparkles-outline" tone="accent" size={44} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="heading" weight="bold">
            {t("updateAvailableTitle")}
          </Text>
          <Text color={c.textMuted}>{t("updateAvailableBody", { v: version })}</Text>
        </View>
      </Row>
      <Button
        title={t("updateButton")}
        icon="arrow-down-circle-outline"
        onPress={() => {
          useUpdates.setState({ available: null });
          void startUpdate();
        }}
      />
      <Button title={t("updateLater")} variant="ghost" onPress={snoozeUpdate} />
    </Sheet>
  );
}

function WhatsNew({ releases }: { releases: ReleaseNotes[] }) {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const notes = (r: ReleaseNotes) =>
    ((lang === "as" ? (r.notesAs ?? r.notesEn) : (r.notesEn ?? r.notesAs)) ?? "")
      .split("\n")
      .map((line) => line.replace(/^\s*[-•*]\s*/, "").trim())
      .filter(Boolean);
  return (
    <Sheet visible onClose={dismissWhatsNew}>
      <Row>
        <IconBadge icon="gift-outline" tone="accent" size={44} />
        <Text variant="heading" weight="bold" style={{ flex: 1 }}>
          {t("whatsNewTitle")}
        </Text>
      </Row>
      {releases.map((release) => (
        <View key={release.build} style={{ gap: space[1] }}>
          {releases.length > 1 ? (
            <Text variant="caption" weight="semibold" color={c.textMuted}>
              {t("whatsNewVersion", { v: release.version })}
            </Text>
          ) : null}
          {notes(release).map((line, i) => (
            <Row key={i} style={{ alignItems: "flex-start" }}>
              <Text color={c.accent}>•</Text>
              <Text style={{ flex: 1 }}>{line}</Text>
            </Row>
          ))}
        </View>
      ))}
      <Button title={t("whatsNewDone")} onPress={dismissWhatsNew} style={{ marginTop: space[2] }} />
    </Sheet>
  );
}
