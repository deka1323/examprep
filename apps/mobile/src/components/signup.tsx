import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, View } from "react-native";

import { Rise } from "@/components/motion.tsx";
import { Sheet } from "@/components/sheet.tsx";
import { Button, Message, PressableScale, Row, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { googleAvailable, signInWithGoogle } from "@/lib/google.ts";
import {
  cardAllowed,
  cardSeen,
  logPrompt,
  snooze,
  useSignupSheet,
  useSignupStatus,
  type SignupMoment,
} from "@/lib/signup.ts";
import { useTheme } from "@/lib/theme.tsx";

import emblemPng from "../../assets/brand/jagoron-emblem-192.png";

/**
 * "Save my progress": Google in one tap where the build has it, else the email sign-up screen.
 * `done` closes the ask before the next screen opens.
 */
export function useSaveProgress(moment: SignupMoment, done?: () => void) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function google() {
    logPrompt(moment, "ACCEPTED");
    setBusy(true);
    setProblem(null);
    try {
      if ((await signInWithGoogle()) === "ok") {
        done?.();
        router.push("/signed-in");
      }
    } catch {
      setProblem(t("googleFailed"));
    } finally {
      setBusy(false);
    }
  }

  function email() {
    if (!googleAvailable) logPrompt(moment, "ACCEPTED");
    done?.();
    router.push("/sign-in");
  }

  return { google, email, busy, problem };
}

/** The buttons every ask shows: Google first (when the build has it), then email. */
function SaveButtons({
  moment,
  done,
  primaryTitle,
}: {
  moment: SignupMoment;
  done?: () => void;
  primaryTitle?: string;
}) {
  const { t } = useT();
  const save = useSaveProgress(moment, done);
  return (
    <>
      {save.problem ? <Message title={save.problem} icon="alert-circle-outline" /> : null}
      {googleAvailable ? (
        <>
          <Button
            title={t("saveGoogle")}
            icon="logo-google"
            onPress={() => void save.google()}
            loading={save.busy}
          />
          <Button
            title={t("useEmailInstead")}
            variant="ghost"
            onPress={save.email}
            disabled={save.busy}
          />
        </>
      ) : (
        <Button title={primaryTitle ?? t("signUpFree")} onPress={save.email} />
      )}
    </>
  );
}

/** The "Save your progress" ask after a good moment. Mounted once, in the root layout. */
export function SignupSheet() {
  const { c, space } = useTheme();
  const { t } = useT();
  const moment = useSignupSheet((s) => s.moment);
  const streak = useSignupSheet((s) => s.streak);
  const hide = useSignupSheet((s) => s.hide);
  const status = useSignupStatus();
  const notNow = () => {
    if (moment) snooze(moment, status.data?.snoozeDays ?? 3);
    hide();
  };
  const text =
    moment === "STREAK"
      ? t("saveStreakText", { n: streak })
      : moment === "TEST_RESULT"
        ? t("saveResultText")
        : t("saveHomeText");
  return (
    <Sheet visible={moment !== null} onClose={notNow}>
      <Row style={{ gap: space[3] }}>
        <Image source={emblemPng} style={{ width: 48, height: 48 }} accessible={false} />
        <Text variant="title" weight="bold" style={{ flex: 1 }}>
          {t("saveTitle")}
        </Text>
      </Row>
      <Text color={c.textMuted}>{text}</Text>
      {moment ? <SaveButtons moment={moment} done={hide} /> : null}
      <Button title={t("notNow")} variant="ghost" onPress={notNow} />
    </Sheet>
  );
}

/**
 * On Home, one slim row: "Save your progress" while asking is allowed (dismissible), or "Sign up
 * to keep practising" once it's required (not dismissible). The button is Google where the build
 * has it; a tap on the row opens sign-up, with email too.
 */
export function SignupCard() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const status = useSignupStatus();
  const [hidden, setHidden] = useState(false);
  const required = status.data?.required === true && !status.data.signedUp;
  const show = required || (!hidden && cardAllowed(status.data));
  const save = useSaveProgress(required ? "REQUIRED" : "HOME_CARD");

  useEffect(() => {
    if (show && !required) cardSeen();
  }, [show, required]);

  if (!show) return null;
  const title = required ? t("requiredTitle") : t("saveTitle");
  return (
    <Rise index={1}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: space[2],
          paddingVertical: space[2],
          paddingHorizontal: space[3],
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: required ? c.accent : c.border,
          backgroundColor: required ? c.accentSoft : c.surface,
        }}
      >
        <PressableScale
          onPress={save.email}
          accessibilityRole="button"
          accessibilityLabel={`${title}. ${required ? t("requiredCardText") : t("saveHomeText")}`}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space[2] }}
        >
          <Image source={emblemPng} style={{ width: 30, height: 30 }} accessible={false} />
          <Text
            variant="caption"
            weight="bold"
            color={save.problem ? c.caution : undefined}
            numberOfLines={2}
            style={{ flex: 1 }}
          >
            {save.problem ?? title}
          </Text>
        </PressableScale>
        <PressableScale
          onPress={() => (googleAvailable ? void save.google() : save.email())}
          disabled={save.busy}
          haptics="light"
          accessibilityRole="button"
          accessibilityLabel={googleAvailable ? t("saveGoogle") : t("signUpFree")}
          hitSlop={6}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            minHeight: 36,
            minWidth: 72,
            paddingHorizontal: space[3],
            borderRadius: radius.pill,
            backgroundColor: c.accent,
          }}
        >
          {save.busy ? (
            <ActivityIndicator color={c.onAccent} />
          ) : (
            <>
              {googleAvailable ? (
                <Ionicons name="logo-google" size={14} color={c.onAccent} />
              ) : null}
              <Text variant="caption" weight="bold" color={c.onAccent}>
                {t("signUpShort")}
              </Text>
            </>
          )}
        </PressableScale>
        {required ? null : (
          <Pressable
            onPress={() => {
              snooze("HOME_CARD", status.data?.snoozeDays ?? 3);
              setHidden(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={t("notNow")}
            hitSlop={10}
          >
            <Ionicons name="close" size={20} color={c.textMuted} />
          </Pressable>
        )}
      </View>
    </Rise>
  );
}

/** The full screen when a guest must sign up to start something new. */
export function SignupRequired() {
  const { c, space } = useTheme();
  const { t } = useT();
  const status = useSignupStatus();
  useEffect(() => logPrompt("REQUIRED", "SHOWN"), []);
  const close = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));
  return (
    <View style={{ flex: 1, justifyContent: "center", gap: space[4] }}>
      <Image
        source={emblemPng}
        style={{ width: 120, height: 120, alignSelf: "center" }}
        accessible={false}
      />
      <Text variant="title" weight="bold" style={{ textAlign: "center" }}>
        {t("requiredTitle")}
      </Text>
      <Text color={c.textMuted} style={{ textAlign: "center" }}>
        {t("requiredText", { n: status.data?.activeDays ?? 7 })}
      </Text>
      <SaveButtons moment="REQUIRED" done={close} />
      <Button title={t("later")} variant="ghost" onPress={close} />
    </View>
  );
}
