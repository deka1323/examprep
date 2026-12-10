import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { Sheet } from "@/components/sheet.tsx";
import { Button, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { placementOn, useAds, watchRewarded } from "@/lib/ads.ts";
import { api } from "@/lib/api.ts";
import { when } from "@/lib/format.ts";
import { usePlan, useProSheet } from "@/lib/pro.ts";
import { useTheme } from "@/lib/theme.tsx";

/** The next Monday in India, when the week's quizzes start again. */
function nextMonday() {
  const ist = new Date(Date.now() + 5.5 * 3_600_000);
  const days = (8 - ist.getUTCDay()) % 7 || 7;
  return new Date(
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days),
  ).toISOString();
}

/** "This is in Pro": what the student hit, in one line, and the way to Pro. Mounted once. */
export function ProSheet() {
  const { c, space } = useTheme();
  const { t, lang } = useT();
  const body = useProSheet((s) => s.body);
  const hide = useProSheet((s) => s.hide);
  const { limits: plan } = usePlan();
  const ads = useAds();
  const queryClient = useQueryClient();
  const [watching, setWatching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!body)
    return (
      <Sheet visible={false} onClose={hide}>
        {null}
      </Sheet>
    );

  const feature = body.error === "DAILY_LIMIT" ? "DAILY_LIMIT" : String(body.feature ?? "");
  const date = (value: unknown) => (typeof value === "string" ? when(value, lang) : "");
  let title: string;
  let text: string;
  let icon: keyof typeof Ionicons.glyphMap = "star";
  switch (feature) {
    case "DAILY_LIMIT":
      icon = "hourglass-outline";
      title = t("proDailyTitle");
      text = t("proDailyText", { n: Number(body.limit ?? 15) });
      break;
    case "MOCK_TESTS":
      icon = "document-text-outline";
      title = t("proMockTitle");
      text = t("proMockText");
      break;
    case "PROGRESS":
      icon = "analytics-outline";
      title = t("proProgressTitle");
      text = t("proProgressText");
      break;
    case "STUDY_TOPIC":
      icon = "book-outline";
      title = t("proStudyTitle");
      text = body.needsChoice
        ? t("proStudyChoose")
        : body.canSwitch
          ? t("proStudyCanSwitch")
          : t("proStudyText", { date: date(body.switchAt) });
      break;
    case "NOTES_SUBJECT":
      icon = "reader-outline";
      title = t("proNotesTitle");
      text = body.canSwitch
        ? t("proNotesCanSwitch")
        : t("proNotesText", { date: date(body.switchAt) });
      break;
    case "QUIZ_LIMIT": {
      icon = "people-outline";
      title = t("proQuizTitle");
      const limits = (body.limits ?? {
        createsPerDay: plan?.quizCreatesPerDay,
        createsPerWeek: plan?.quizCreatesPerWeek,
        perWeek: plan?.quizzesPerWeek,
      }) as Record<string, number | null>;
      const usage = (body.usage ?? { resetsOn: nextMonday() }) as Record<string, unknown>;
      const key =
        (
          {
            DAY: "proQuizDay",
            WEEK_CREATE: "proQuizWeekCreate",
            WEEK_TOTAL: "proQuizWeek",
          } as Record<string, Key>
        )[String(body.limit)] ?? "proQuizWeek";
      text = t(key, {
        day: limits.createsPerDay ?? "",
        week: limits.createsPerWeek ?? "",
        total: limits.perWeek ?? "",
        date: date(usage.resetsOn),
      });
      break;
    }
    default:
      title = t("proGenericTitle");
      text = t("proGenericText");
  }

  return (
    <Sheet visible onClose={hide}>
      <Row style={{ alignItems: "flex-start" }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: c.accentSoft,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name={icon} size={22} color={c.accent} />
        </View>
        <View style={{ flex: 1, gap: space[1] }}>
          <Text variant="heading" weight="bold">
            {title}
          </Text>
          <Text color={c.textMuted}>{text}</Text>
        </View>
      </Row>
      {feature === "DAILY_LIMIT" && placementOn(ads, "REWARDED") && (ads.rewardedLeft ?? 0) > 0 ? (
        <Button
          title={`${t("adRewardedButton", { n: ads.rewardedQuestions ?? 5 })} · ${t(
            "adRewardedLeft",
            {
              n: ads.rewardedLeft ?? 0,
            },
          )}`}
          icon="play-circle"
          variant="secondary"
          loading={watching}
          onPress={async () => {
            setWatching(true);
            setNote(null);
            const me = await api<{ id: string }>("/me").catch(() => null);
            const result = me ? await watchRewarded(ads, me.id, queryClient) : "FAILED";
            setWatching(false);
            if (result === "EARNED") {
              hide();
              setNote(null);
            } else if (result === "FAILED") setNote(t("adRewardedFailed"));
          }}
        />
      ) : null}
      {note ? (
        <Text variant="caption" color={c.caution}>
          {note}
        </Text>
      ) : null}
      <Text variant="caption" color={c.textMuted}>
        {t("proPitch")}
      </Text>
      <Button
        title={t("proSee")}
        icon="star"
        onPress={() => {
          hide();
          router.push({ pathname: "/plans", params: { reason: feature } });
        }}
      />
      <Button title={t("proNotNow")} variant="ghost" onPress={hide} />
    </Sheet>
  );
}
