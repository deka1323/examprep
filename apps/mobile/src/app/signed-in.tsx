import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { Button, Loading, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError } from "@/lib/api.ts";
import { useSettings } from "@/lib/settings.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";
import type { Me } from "@/lib/types.ts";

/** The name every guest starts with; it means "no name chosen yet". */
const UNNAMED = "Aspirant";

/**
 * Right after signing in: says which account it is, and asks for what is still missing. The name
 * is only suggested from Google, because other students see it on leaderboards.
 */
export default function SignedIn() {
  const { t } = useT();
  const { phone } = useLocalSearchParams<{ phone?: "taken" }>();
  const me = useQuery({ queryKey: ["me", "signed-in"], queryFn: () => api<Me>("/me"), gcTime: 0 });

  if (me.isPending) {
    return (
      <Screen edges={["top", "bottom"]}>
        <Loading />
      </Screen>
    );
  }
  if (!me.data) {
    return (
      <Screen edges={["top", "bottom"]}>
        <Message
          title={t("somethingWrong")}
          action={t("retry")}
          onAction={() => me.refetch()}
          icon="cloud-offline-outline"
        />
      </Screen>
    );
  }
  return <Details me={me.data} phoneTaken={phone === "taken"} />;
}

function Details({ me, phoneTaken }: { me: Me; phoneTaken: boolean }) {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const chosen = me.profile?.displayName;
  const [askName] = useState(!chosen || chosen === UNNAMED);
  const [askPhone] = useState(!me.phoneNumber);
  const [name, setName] = useState(me.suggestedName ?? "");
  const [digits, setDigits] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(phoneTaken ? t("phoneTaken") : null);

  /** Back to where they were, or into the app with the exams saved on the account. */
  async function leave() {
    await queryClient.invalidateQueries();
    const settings = useSettings.getState();
    if (!settings.onboarded) {
      const primary = me.targets.find((target) => target.isPrimary) ?? me.targets[0];
      if (!primary) return router.replace("/onboarding");
      settings.update({
        primaryPaperId: primary.examPaperId,
        currentPaperId: null,
        onboarded: true,
      });
      return router.replace("/(tabs)");
    }
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  async function save() {
    if (digits && !/^[6-9]\d{9}$/.test(digits)) return setProblem(t("invalidPhone"));
    setBusy(true);
    setProblem(null);
    try {
      if (askName && name.trim())
        await api("/me/profile", { method: "PUT", body: { displayName: name.trim() } });
      if (digits) await api("/me/phone", { method: "PUT", body: { phoneNumber: `+91${digits}` } });
      await leave();
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.code === "PHONE_TAKEN"
          ? t("phoneTaken")
          : t("somethingWrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  const input = {
    minHeight: 56,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    fontSize: 18,
    color: c.text,
    backgroundColor: c.surface,
    fontFamily: fontFamily.en.medium,
  } as const;

  return (
    <Screen edges={["top", "bottom"]}>
      <Text variant="title" weight="bold" style={{ marginTop: space[4] }}>
        {t("signedInTitle")}
      </Text>
      {me.email ? <Text weight="semibold">{me.email}</Text> : null}
      <Text color={c.textMuted}>{t("signedInText")}</Text>

      {askName ? (
        <View style={{ gap: space[1] }}>
          <Text variant="label" weight="semibold" color={c.textMuted}>
            {t("nameTitle")}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            maxLength={40}
            autoComplete="name"
            accessibilityLabel={t("nameTitle")}
            style={input}
          />
          <Text variant="caption" color={c.textMuted}>
            {t("nameHint")}
          </Text>
        </View>
      ) : null}

      {askPhone ? (
        <View style={{ gap: space[1] }}>
          <Text variant="label" weight="semibold" color={c.textMuted}>
            {t("phoneOptionalTitle")}
          </Text>
          <Row>
            <Text variant="heading" weight="semibold">
              +91
            </Text>
            <TextInput
              value={digits}
              onChangeText={(v) => setDigits(v.replace(/\D/g, "").slice(0, 10))}
              keyboardType="phone-pad"
              autoComplete="tel"
              accessibilityLabel={t("phoneOptionalTitle")}
              placeholder="98765 43210"
              placeholderTextColor={c.textMuted}
              style={[input, { flex: 1, letterSpacing: 1 }]}
            />
          </Row>
        </View>
      ) : null}

      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}

      <Button title={t("continue")} onPress={() => void save()} loading={busy} />
      {askName || askPhone ? (
        <Button title={t("later")} variant="ghost" onPress={() => void leave()} disabled={busy} />
      ) : null}
    </Screen>
  );
}
