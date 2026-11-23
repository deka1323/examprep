import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { TextInput } from "react-native";

import { Button, IconButton, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { ApiError, auth, replaceSession } from "@/lib/api.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

/**
 * Phone sign-in. Sent with the guest session, so everything done as a guest moves to the
 * account (the server merges it).
 */
export default function SignIn() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const [digits, setDigits] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const phone = `+91${digits}`;

  const input = {
    minHeight: 56,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    fontSize: 20,
    color: c.text,
    backgroundColor: c.surface,
    fontFamily: fontFamily.en.medium,
    letterSpacing: 1,
  } as const;

  async function sendCode() {
    if (!/^[6-9]\d{9}$/.test(digits)) return setProblem(t("invalidPhone"));
    setBusy(true);
    setProblem(null);
    try {
      await auth("/phone-number/send-otp", { phoneNumber: phone });
      setSent(true);
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status === 503
          ? t("signInUnavailable")
          : t("somethingWrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await auth("/phone-number/verify", { phoneNumber: phone, code });
      const token = response.headers.get("set-auth-token");
      if (token) await replaceSession(token);
      await queryClient.invalidateQueries();
      router.back();
    } catch {
      setProblem(t("wrongCode"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
      </Row>
      <Text variant="title" weight="bold">
        {sent ? t("codeTitle") : t("phoneTitle")}
      </Text>
      <Text color={c.textMuted}>{sent ? t("codeHint", { phone }) : t("phoneHint")}</Text>
      {sent ? (
        <TextInput
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          accessibilityLabel={t("codeTitle")}
          style={input}
        />
      ) : (
        <Row>
          <Text variant="heading" weight="semibold">
            +91
          </Text>
          <TextInput
            value={digits}
            onChangeText={(v) => setDigits(v.replace(/\D/g, "").slice(0, 10))}
            keyboardType="phone-pad"
            autoComplete="tel"
            accessibilityLabel={t("phoneTitle")}
            style={[input, { flex: 1 }]}
          />
        </Row>
      )}
      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}
      {sent ? (
        <Button title={t("verify")} onPress={verify} loading={busy} disabled={code.length !== 6} />
      ) : (
        <Button
          title={t("sendCode")}
          onPress={sendCode}
          loading={busy}
          disabled={digits.length !== 10}
        />
      )}
    </Screen>
  );
}
