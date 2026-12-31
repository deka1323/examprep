import { readingScale } from "@examprep/ui-tokens";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { Button, Card, Chip, IconButton, Row, Screen, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Sheet } from "@/components/sheet.tsx";
import { deleteAccount, logOut } from "@/lib/account.ts";

import { api } from "@/lib/api.ts";
import { readPack, refreshPack, remaining } from "@/lib/pack.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { clampScale, useSettings } from "@/lib/settings.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Me, ReadingTheme } from "@/lib/types.ts";

const THEMES: ReadingTheme[] = ["SYSTEM", "LIGHT", "DARK", "SEPIA"];
const GOALS = [10, 20, 30, 50, 100];
const PACK_SIZES = [50, 150, 300];

export default function SettingsScreen() {
  const { c, space } = useTheme();
  const { t } = useT();
  const s = useSettings();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const paperId = usePrimaryPaper();
  const [saved, setSaved] = useState(() => (paperId ? remaining(readPack(paperId)) : 0));
  const [updating, setUpdating] = useState(false);
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);

  async function confirmDelete() {
    setBusy(true);
    setDeleteFailed(false);
    try {
      await deleteAccount(queryClient);
      setDeleting(false);
      router.replace("/onboarding");
    } catch {
      setDeleteFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const [loggingOut, setLoggingOut] = useState(false);
  const [logOutProblem, setLogOutProblem] = useState<Key | null>(null);

  async function confirmLogOut() {
    setBusy(true);
    setLogOutProblem(null);
    try {
      const result = await logOut(queryClient);
      if (result !== "DONE")
        return setLogOutProblem(result === "WORKOUT" ? "logOutWorkout" : "logOutOffline");
      setLoggingOut(false);
      router.replace("/onboarding");
    } catch {
      setLogOutProblem("somethingWrong");
    } finally {
      setBusy(false);
    }
  }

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
        t("placeTitle"),
        <Button
          title={t("change")}
          variant="secondary"
          icon="location-outline"
          onPress={() => router.push("/place")}
        />,
      )}
      {section(
        t("boardName"),
        <View style={{ gap: space[2] }}>
          <TextInput
            defaultValue={me.data?.profile?.displayName ?? ""}
            maxLength={40}
            accessibilityLabel={t("boardName")}
            onEndEditing={(e) => {
              const name = e.nativeEvent.text.trim();
              if (name)
                api("/me/profile", { method: "PUT", body: { displayName: name } })
                  .then(() => me.refetch())
                  .catch(() => undefined);
            }}
            style={{
              minHeight: 48,
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: 12,
              paddingHorizontal: space[3],
              color: c.text,
              backgroundColor: c.surface,
              fontSize: 16,
            }}
          />
          <Text variant="caption" color={c.textMuted}>
            {t("boardVisibility")}
          </Text>
          <Row style={{ flexWrap: "wrap" }}>
            {(["PUBLIC", "GROUPS_ONLY", "HIDDEN"] as const).map((v) => (
              <Chip
                key={v}
                label={t(`visibility${v}` as Key)}
                selected={
                  (me.data?.profile as { leaderboardVisibility?: string } | null | undefined)
                    ?.leaderboardVisibility === v
                }
                onPress={() =>
                  api("/me/profile", { method: "PUT", body: { leaderboardVisibility: v } })
                    .then(() => me.refetch())
                    .catch(() => undefined)
                }
              />
            ))}
          </Row>
        </View>,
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
      {section(
        t("account"),
        <View style={{ gap: space[2] }}>
          {me.data && !me.data.isAnonymous ? (
            <>
              {me.data.email ? <Text>{me.data.email}</Text> : null}
              {me.data.phoneNumber ? <Text color={c.textMuted}>{me.data.phoneNumber}</Text> : null}
              <Button
                title={t("logOut")}
                variant="secondary"
                icon="log-out-outline"
                onPress={() => {
                  setLogOutProblem(null);
                  setLoggingOut(true);
                }}
              />
            </>
          ) : (
            <>
              <Text color={c.textMuted}>{t("guestBody")}</Text>
              <Button
                title={t("signIn")}
                variant="secondary"
                onPress={() => router.push("/sign-in")}
              />
            </>
          )}
          <Button
            title={t("deleteAccount")}
            variant="ghost"
            icon="trash-outline"
            onPress={() => {
              setTyped("");
              setDeleteFailed(false);
              setDeleting(true);
            }}
          />
        </View>,
      )}
      <Sheet visible={loggingOut} onClose={() => !busy && setLoggingOut(false)}>
        <Text variant="heading" weight="bold">
          {t("logOutTitle")}
        </Text>
        <Text color={c.textMuted}>
          {t("logOutText", { account: me.data?.email ?? me.data?.phoneNumber ?? "" })}
        </Text>
        {logOutProblem ? <Text color={c.wrong}>{t(logOutProblem)}</Text> : null}
        <Button
          title={t("logOut")}
          icon="log-out-outline"
          loading={busy}
          onPress={() => void confirmLogOut()}
        />
        <Button
          title={t("cancel")}
          variant="ghost"
          disabled={busy}
          onPress={() => setLoggingOut(false)}
        />
      </Sheet>
      <Sheet visible={deleting} onClose={() => !busy && setDeleting(false)}>
        <Text variant="heading" weight="bold">
          {t("deleteAccountTitle")}
        </Text>
        <Text color={c.textMuted}>{t("deleteAccountText")}</Text>
        <Text color={c.textMuted}>{t("deleteAccountPurchases")}</Text>
        <Text weight="semibold">{t("deleteAccountType")}</Text>
        <TextInput
          value={typed}
          onChangeText={setTyped}
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel={t("deleteAccountType")}
          placeholder="DELETE"
          placeholderTextColor={c.textMuted}
          style={{
            minHeight: 48,
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: 12,
            paddingHorizontal: space[3],
            color: c.text,
            backgroundColor: c.surface,
            fontSize: 16,
          }}
        />
        {deleteFailed ? <Text color={c.wrong}>{t("somethingWrong")}</Text> : null}
        <Button
          title={t("deleteAccountConfirm")}
          icon="trash-outline"
          loading={busy}
          disabled={typed.trim().toUpperCase() !== "DELETE"}
          onPress={confirmDelete}
        />
        <Button
          title={t("cancel")}
          variant="ghost"
          disabled={busy}
          onPress={() => setDeleting(false)}
        />
      </Sheet>
    </Screen>
  );
}
