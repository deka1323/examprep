import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { Button, IconButton, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError, auth, replaceSession } from "@/lib/api.ts";
import { googleAvailable, signInWithGoogle } from "@/lib/google.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Sign up or sign in: email and mobile number. The code goes to the email for now (SMS comes
 * with an SMS provider); the number is saved on the account. Sent with the guest session, so
 * everything done as a guest moves to the account (the server merges it).
 */
export default function SignIn() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"details" | "code" | "phone">("details");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Signed in with Google: the mobile number is then optional. */
  const [viaGoogle, setViaGoogle] = useState(false);
  const address = email.trim().toLowerCase();
  const phone = `+91${digits}`;
  const detailsOk = EMAIL.test(address) && /^[6-9]\d{9}$/.test(digits);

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

  async function sendCode() {
    if (!EMAIL.test(address)) return setProblem(t("invalidEmail"));
    if (!/^[6-9]\d{9}$/.test(digits)) return setProblem(t("invalidPhone"));
    setBusy(true);
    setProblem(null);
    try {
      await auth("/email-otp/send-verification-otp", { email: address, type: "sign-in" });
      setCode("");
      setStep("code");
    } catch (error) {
      setProblem(
        error instanceof ApiError && error.status === 503
          ? t("signInUnavailable")
          : error instanceof ApiError && error.status === 429
            ? t("tooManyTries")
            : error instanceof ApiError && error.status === 400
              ? t("invalidEmail")
              : t("somethingWrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  /** Saves the number on the account; false when another account already has it. */
  async function savePhone() {
    try {
      await api("/me/phone", { method: "PUT", body: { phoneNumber: phone } });
      return true;
    } catch (error) {
      // A number already verified on this account stays as it is.
      if (error instanceof ApiError && error.code === "PHONE_VERIFIED") return true;
      if (error instanceof ApiError && error.code === "PHONE_TAKEN") return false;
      throw error;
    }
  }

  async function finish() {
    await queryClient.invalidateQueries();
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  async function verify() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await auth("/sign-in/email-otp", { email: address, otp: code });
      const token = response.headers.get("set-auth-token");
      if (token) await replaceSession(token);
    } catch {
      setBusy(false);
      return setProblem(t("wrongCode"));
    }
    try {
      if (await savePhone()) return await finish();
      setStep("phone");
      setProblem(t("phoneTaken"));
    } catch {
      // Signed in; the number can be added later.
      await finish();
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setBusy(true);
    setProblem(null);
    try {
      if ((await signInWithGoogle()) === "cancelled") return;
      setViaGoogle(true);
      // A returning student may already have their number on the account.
      const me = await api<{ phoneNumber: string | null }>("/me").catch(() => null);
      if (me?.phoneNumber) return await finish();
      setStep("phone");
    } catch {
      setProblem(t("googleFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function retryPhone() {
    if (!/^[6-9]\d{9}$/.test(digits)) return setProblem(t("invalidPhone"));
    setBusy(true);
    setProblem(null);
    try {
      if (await savePhone()) return await finish();
      setProblem(t("phoneTaken"));
    } catch {
      setProblem(t("somethingWrong"));
    } finally {
      setBusy(false);
    }
  }

  const phoneField = (
    <View style={{ gap: space[1] }}>
      <Text variant="label" weight="semibold" color={c.textMuted}>
        {t("phoneTitle")}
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
          textContentType="telephoneNumber"
          accessibilityLabel={t("phoneTitle")}
          placeholder="98765 43210"
          placeholderTextColor={c.textMuted}
          style={[input, { flex: 1, letterSpacing: 1 }]}
        />
      </Row>
    </View>
  );

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
      </Row>
      <Text variant="title" weight="bold">
        {step === "code" ? t("codeTitle") : step === "phone" ? t("phoneTitle") : t("signUpTitle")}
      </Text>
      <Text color={c.textMuted}>
        {step === "code"
          ? t("codeHint", { phone: address })
          : step === "phone"
            ? viaGoogle
              ? t("phoneOptionalHint")
              : t("phoneAgainHint")
            : t("signUpHint")}
      </Text>

      {step === "details" && googleAvailable ? (
        <>
          <Button
            title={t("saveGoogle")}
            icon="logo-google"
            onPress={() => void google()}
            loading={busy}
          />
          <Row style={{ gap: space[3] }}>
            <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
            <Text variant="caption" color={c.textMuted}>
              {t("orDivider")}
            </Text>
            <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
          </Row>
        </>
      ) : null}
      {step === "details" ? (
        <>
          <View style={{ gap: space[1] }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {t("emailTitle")}
            </Text>
            <TextInput
              value={email}
              onChangeText={(v) => setEmail(v.replace(/\s/g, "").slice(0, 120))}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              accessibilityLabel={t("emailTitle")}
              placeholder="name@gmail.com"
              placeholderTextColor={c.textMuted}
              style={input}
            />
          </View>
          {phoneField}
        </>
      ) : null}
      {step === "code" ? (
        <TextInput
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          accessibilityLabel={t("codeTitle")}
          style={[input, { fontSize: 24, letterSpacing: 6 }]}
        />
      ) : null}
      {step === "phone" ? phoneField : null}

      {problem ? <Message title={problem} icon="alert-circle-outline" /> : null}

      {step === "details" ? (
        <Button title={t("sendCode")} onPress={sendCode} loading={busy} disabled={!detailsOk} />
      ) : null}
      {step === "code" ? (
        <>
          <Button
            title={t("verify")}
            onPress={verify}
            loading={busy}
            disabled={code.length !== 6}
          />
          <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
            {t("codeSpam")}
          </Text>
          <Row style={{ justifyContent: "center" }}>
            <Button title={t("resendCode")} variant="ghost" onPress={sendCode} disabled={busy} />
            <Button
              title={t("changeEmail")}
              variant="ghost"
              onPress={() => {
                setProblem(null);
                setStep("details");
              }}
            />
          </Row>
        </>
      ) : null}
      {step === "phone" ? (
        <>
          <Button title={t("savePhone")} onPress={retryPhone} loading={busy} />
          <Button title={t("later")} variant="ghost" onPress={() => void finish()} />
        </>
      ) : null}

      <Text variant="caption" color={c.textMuted} style={{ textAlign: "center" }}>
        {t("legalAgree")}{" "}
        <Text
          variant="caption"
          color={c.accent}
          onPress={() => router.push({ pathname: "/legal/[doc]", params: { doc: "terms" } })}
        >
          {t("legalTerms")}
        </Text>
        {" · "}
        <Text
          variant="caption"
          color={c.accent}
          onPress={() => router.push({ pathname: "/legal/[doc]", params: { doc: "privacy" } })}
        >
          {t("legalPrivacy")}
        </Text>
      </Text>
    </Screen>
  );
}
