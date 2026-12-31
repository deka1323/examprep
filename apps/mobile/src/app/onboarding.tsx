import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Image, TextInput, useWindowDimensions, View } from "react-native";

import { Rise } from "@/components/motion.tsx";
import { SearchableSelect } from "@/components/select-search.tsx";
import {
  Button,
  Chip,
  Loading,
  Message,
  PressableScale,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import { sendAttribution } from "@/lib/billing.ts";
import { useSettings } from "@/lib/settings.ts";
import { fontFamily, useTheme } from "@/lib/theme.tsx";
import type { AttributionView, CatalogExam, HeardFrom } from "@/lib/types.ts";

import welcomePng from "../../assets/brand/welcome-illustration.webp";

const MAX_EXAMS = 5;
type Step = "welcome" | "exam" | "place" | "heard";
const HEARD: HeardFrom[] = [
  "YOUTUBE",
  "INSTAGRAM",
  "FACEBOOK",
  "TELEGRAM",
  "WHATSAPP",
  "FRIEND",
  "PLAY_STORE",
  "COACHING",
  "OTHER",
];
/** Answers where a creator's channel or post is likely the source. */
const SOCIAL = new Set<HeardFrom>(["YOUTUBE", "INSTAGRAM", "FACEBOOK", "TELEGRAM", "WHATSAPP"]);

interface Place {
  id: string;
  nameEn: string;
  nameAs: string | null;
}

/**
 * About a minute: welcome, exams (one or more) and district. Questions start in English (each
 * question can switch language); the daily question limit comes from the plan.
 * The app itself stays in English (Settings can change it); phone sign-in comes later.
 */
export default function Onboarding() {
  const { c, space, radius } = useTheme();
  const { width } = useWindowDimensions();
  const { t, pick } = useT();
  const update = useSettings((s) => s.update);
  const [step, setStep] = useState<Step>("welcome");
  const [paperIds, setPaperIds] = useState<string[]>([]);
  const [districtId, setDistrictId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [heard, setHeard] = useState<HeardFrom | null>(null);
  const [heardCreator, setHeardCreator] = useState<string | null>(null);
  const [heardText, setHeardText] = useState("");

  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<CatalogExam[]>("/catalog"),
  });
  const districts = useQuery({
    queryKey: ["locations", "root"],
    queryFn: () => api<Place[]>("/locations"),
  });
  const hasPlaces = (districts.data?.length ?? 0) > 0;
  const creators = useQuery({
    queryKey: ["listed-creators"],
    queryFn: () => api<Array<{ id: string; name: string }>>("/creators"),
    enabled: step === "heard",
  });

  /**
   * "Where did you hear about us?" is asked unless the install's link or a code already says
   * (the install report goes first, so a creator's link is known by then). Offline: not asked.
   */
  async function afterSetup() {
    setSaving(true);
    const view = await sendAttribution()
      .catch(() => undefined)
      .then(() => api<AttributionView>("/attribution"))
      .catch(() => null);
    setSaving(false);
    if (view?.askHeardFrom) setStep("heard");
    else await finish();
  }

  async function saveHeard() {
    if (!heard) return;
    setSaving(true);
    await api("/attribution/heard-from", {
      method: "PUT",
      body: {
        heardFrom: heard,
        creatorId: SOCIAL.has(heard) ? heardCreator : null,
        text: heard === "OTHER" && heardText.trim() ? heardText.trim() : null,
      },
    }).catch(() => undefined);
    await finish();
  }

  function toggle(id: string) {
    setPaperIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= MAX_EXAMS ? ids : [...ids, id],
    );
  }

  async function finish() {
    const primary = paperIds[0];
    if (!primary) return;
    setSaving(true);
    try {
      await api("/me/target-exams", {
        method: "PUT",
        body: { papers: paperIds.map((id) => ({ examPaperId: id, isPrimary: id === primary })) },
      });
      await api("/me/profile", {
        method: "PUT",
        body: {
          appLanguage: "EN",
          questionLanguage: useSettings.getState().questionLanguage.toUpperCase(),
          ...(districtId ? { locationId: districtId } : {}),
        },
      });
      update({
        appLanguage: "en",
        primaryPaperId: primary,
        currentPaperId: null,
        onboarded: true,
      });
      router.replace("/(tabs)");
    } finally {
      setSaving(false);
    }
  }

  const header = (title: string, hint?: string) => (
    <Rise index={0} style={{ gap: space[1], marginTop: space[4] }}>
      <Text variant="title" weight="bold">
        {title}
      </Text>
      {hint ? <Text color={c.textMuted}>{hint}</Text> : null}
    </Rise>
  );

  if (step === "welcome") {
    return (
      <Screen edges={["top", "bottom"]}>
        <Rise index={0}>
          {/* Students studying and training, the Secretariat at sunrise: the path this app is for. */}
          <Image
            source={welcomePng}
            accessibilityIgnoresInvertColors
            accessible={false}
            style={{
              width: Math.min(width - space[4] * 2, 340),
              height: Math.min(width - space[4] * 2, 340),
              alignSelf: "center",
              marginTop: space[4],
            }}
            resizeMode="contain"
          />
        </Rise>
        <Rise index={1} style={{ gap: space[2], marginTop: space[4] }}>
          <Text variant="display" weight="bold">
            {t("onbWelcomeTitle")}
          </Text>
          <Text color={c.textMuted}>{t("onbWelcomeBody")}</Text>
        </Rise>
        <Rise index={2}>
          <Button title={t("onbGetStarted")} icon="arrow-forward" onPress={() => setStep("exam")} />
          <Button
            title={t("onbHaveAccount")}
            variant="ghost"
            onPress={() => router.push("/sign-in")}
          />
        </Rise>
      </Screen>
    );
  }

  if (step === "exam") {
    return (
      <Screen edges={["top", "bottom"]}>
        {header(t("onbExamsTitle"), t("onbExamsHint"))}
        {catalog.isPending ? <Loading /> : null}
        {catalog.isError ? (
          <Message
            title={t("somethingWrong")}
            action={t("retry")}
            onAction={() => catalog.refetch()}
            icon="cloud-offline-outline"
          />
        ) : null}
        {catalog.data?.map((exam, i) => (
          <Rise key={exam.id} index={i + 1} style={{ gap: space[2] }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {pick(exam)}
            </Text>
            {exam.papers.map((paper) => {
              const order = paperIds.indexOf(paper.id);
              const selected = order >= 0;
              return (
                <PressableScale
                  key={paper.id}
                  onPress={() => toggle(paper.id)}
                  haptics="selection"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  style={{
                    minHeight: 58,
                    padding: space[4],
                    borderRadius: radius.lg,
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? c.accent : c.border,
                    backgroundColor: selected ? c.accentSoft : c.surface,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space[3],
                  }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="semibold">
                      {paper.code === "WRITTEN" ? pick(exam) : pick(paper)}
                    </Text>
                    {!paper.ready ? (
                      <Text variant="caption" color={c.textMuted}>
                        {t("examNotReady")}
                      </Text>
                    ) : null}
                  </View>
                  {order === 0 ? (
                    <View style={{ alignSelf: "center" }}>
                      <Chip label={t("examMain")} tone="highlight" />
                    </View>
                  ) : null}
                  <Ionicons
                    name={selected ? "checkbox" : "square-outline"}
                    size={24}
                    color={selected ? c.accent : c.textMuted}
                  />
                </PressableScale>
              );
            })}
          </Rise>
        ))}
        <Button
          title={hasPlaces ? t("next") : t("letsStart")}
          icon={hasPlaces ? undefined : "rocket"}
          onPress={() => (hasPlaces ? setStep("place") : afterSetup())}
          disabled={paperIds.length === 0}
          loading={saving}
        />
      </Screen>
    );
  }

  if (step === "place") {
    return (
      <Screen edges={["top", "bottom"]}>
        {header(t("onbDistrictTitle"), t("onbDistrictHint"))}
        <Rise index={1}>
          <SearchableSelect
            value={districtId}
            options={(districts.data ?? []).map((d) => ({
              id: d.id,
              label: pick(d),
              keywords: [d.nameEn, d.nameAs ?? ""].filter(Boolean),
            }))}
            onChange={setDistrictId}
            placeholder={t("onbDistrictPlaceholder")}
            searchPlaceholder={t("onbDistrictSearch")}
            emptyText={t("onbDistrictNone")}
            accessibilityLabel={t("onbDistrictTitle")}
          />
        </Rise>
        <Button
          title={t("letsStart")}
          icon="rocket"
          onPress={afterSetup}
          disabled={!districtId}
          loading={saving}
        />
        <Button
          title={t("skip")}
          variant="ghost"
          onPress={() => {
            setDistrictId(null);
            afterSetup();
          }}
          disabled={saving}
        />
      </Screen>
    );
  }

  if (step === "heard") {
    const listed = creators.data ?? [];
    return (
      <Screen edges={["top", "bottom"]}>
        {header(t("heardTitle"), t("heardHint"))}
        <Rise index={1}>
          <Row style={{ flexWrap: "wrap" }}>
            {HEARD.map((h) => (
              <Chip
                key={h}
                label={t(`heard${h}` as Key)}
                selected={heard === h}
                onPress={() => {
                  setHeard(h);
                  if (!SOCIAL.has(h)) setHeardCreator(null);
                }}
              />
            ))}
          </Row>
        </Rise>
        {heard && SOCIAL.has(heard) && listed.length ? (
          <Rise index={2} style={{ gap: space[2], marginTop: space[2] }}>
            <Text weight="semibold">{t("heardWhichCreator")}</Text>
            <Row style={{ flexWrap: "wrap" }}>
              {listed.map((creator) => (
                <Chip
                  key={creator.id}
                  label={creator.name}
                  selected={heardCreator === creator.id}
                  onPress={() => setHeardCreator(creator.id)}
                />
              ))}
              <Chip
                label={t("heardNotSure")}
                selected={heardCreator === null}
                onPress={() => setHeardCreator(null)}
              />
            </Row>
          </Rise>
        ) : null}
        {heard === "OTHER" ? (
          <TextInput
            value={heardText}
            onChangeText={(v) => setHeardText(v.slice(0, 120))}
            placeholder={t("heardOtherPlaceholder")}
            placeholderTextColor={c.textMuted}
            accessibilityLabel={t("heardOtherPlaceholder")}
            style={{
              minHeight: 48,
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: radius.md,
              paddingHorizontal: space[3],
              fontSize: 16,
              color: c.text,
              backgroundColor: c.surface,
              fontFamily: fontFamily.en.regular,
            }}
          />
        ) : null}
        <Button
          title={t("letsStart")}
          icon="rocket"
          onPress={saveHeard}
          disabled={!heard}
          loading={saving}
        />
      </Screen>
    );
  }

  return null;
}
