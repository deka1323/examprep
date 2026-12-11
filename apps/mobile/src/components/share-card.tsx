import { Ionicons } from "@expo/vector-icons";
import { colors } from "@examprep/ui-tokens";
import * as Sharing from "expo-sharing";
import { useRef, useState, type ComponentProps, type ComponentRef, type RefObject } from "react";
import { Image, Platform, Share, useWindowDimensions, View } from "react-native";
import { captureRef, releaseCapture } from "react-native-view-shot";

import { Sheet } from "@/components/sheet.tsx";
import { Button, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";

import emblemPng from "../../assets/brand/jagoron-emblem-192.png";

/** What a card shows. Numbers only: the card writes the words in the app language. */
export type ShareCardData =
  | { kind: "practice"; title: string; correct: number; total: number; streak?: number }
  | {
      kind: "test";
      title: string;
      score: number;
      total: number;
      rank?: { rank: number; of: number; percentile: number; districtRank: number | null } | null;
    }
  | { kind: "live"; rank: number; score: number; correct: number; total: number }
  | { kind: "challenge"; correct: number; total: number; code: string }
  | { kind: "streak"; days: number };

/** The card's design size (4:5, what WhatsApp status and Instagram show uncropped). */
const W = 360;
const H = 450;
/** The image is always 1080 × 1350, whatever the phone. */
const OUT = { width: 1080, height: 1350 };

// Cards keep the brand's light palette whatever theme the app is in: they are seen elsewhere.
const C = colors.light;
const ICON: Record<ShareCardData["kind"], ComponentProps<typeof Ionicons>["name"]> = {
  practice: "ribbon",
  test: "document-text",
  live: "flash",
  challenge: "trophy",
  streak: "flame",
};

/** The big figure gets smaller as it gets longer, so "72.5/100" still fits on one line. */
export function figureSize(text: string): number {
  const n = [...text].length;
  return n <= 3 ? 104 : n <= 5 ? 80 : n <= 7 ? 60 : n <= 9 ? 48 : 40;
}

function lines(
  data: ShareCardData,
  t: ReturnType<typeof useT>["t"],
): { label: string; figure: string; sub: string[] } {
  switch (data.kind) {
    case "practice":
      return {
        label: data.title || t("cardPractice"),
        figure: `${data.correct}/${data.total}`,
        sub: [
          t("cardRight", { c: data.correct, t: data.total }),
          ...(data.streak ? [t("streakDays", { n: data.streak })] : []),
        ],
      };
    case "test":
      return {
        label: data.title || t("cardTest"),
        figure: `${data.score}/${data.total}`,
        sub: data.rank
          ? [
              t("rankOf", { rank: data.rank.rank, of: data.rank.of }),
              ...(data.rank.of > 1 ? [t("percentile", { p: data.rank.percentile })] : []),
              ...(data.rank.districtRank
                ? [t("districtRank", { rank: data.rank.districtRank })]
                : []),
            ]
          : [],
      };
    case "live":
      return {
        label: t("cardLive"),
        figure: `#${data.rank}`,
        sub: [t("cardLiveScore", { score: data.score, c: data.correct, t: data.total })],
      };
    case "challenge":
      return {
        label: t("cardChallenge"),
        figure: `${data.correct}/${data.total}`,
        sub: [t("cardChallengeCode", { code: data.code })],
      };
    case "streak":
      return { label: t("cardStreak"), figure: String(data.days), sub: [t("cardStreakBody")] };
  }
}

/** The card itself, drawn at `width` (its height follows at 4:5). */
export function ShareCard({ data, width = W }: { data: ShareCardData; width?: number }) {
  const { t } = useT();
  const k = width / W;
  const s = (n: number) => Math.round(n * k);
  const { label, figure, sub } = lines(data, t);
  const size = figureSize(figure);
  return (
    <View
      style={{
        width,
        height: s(H),
        backgroundColor: C.accent,
        padding: s(20),
        gap: s(14),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: s(8) }}>
        <View
          style={{
            width: s(30),
            height: s(30),
            borderRadius: s(9),
            backgroundColor: C.onAccent,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Image
            source={emblemPng}
            style={{ width: s(26), height: s(26) }}
            accessibilityIgnoresInvertColors
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text weight="bold" color={C.onAccent} style={{ fontSize: s(17), lineHeight: s(22) }}>
            {t("appName")}
          </Text>
          <Text
            color={C.onAccent}
            numberOfLines={2}
            style={{ fontSize: s(11), lineHeight: s(16), opacity: 0.85 }}
          >
            {t("cardTagline")}
          </Text>
        </View>
      </View>

      <View
        style={{
          flex: 1,
          backgroundColor: C.surface,
          borderRadius: s(22),
          padding: s(20),
          alignItems: "center",
          justifyContent: "center",
          gap: s(6),
        }}
      >
        <Ionicons name={ICON[data.kind]} size={s(30)} color={C.accent} />
        <Text
          weight="semibold"
          color={C.textMuted}
          numberOfLines={2}
          style={{ fontSize: s(15), lineHeight: s(22), textAlign: "center" }}
        >
          {label}
        </Text>
        <Text
          weight="bold"
          color={C.text}
          style={{ fontSize: s(size), lineHeight: s(size * 1.15), textAlign: "center" }}
        >
          {figure}
        </Text>
        {sub.map((line, i) => (
          <Text
            key={line}
            weight={i === 0 ? "semibold" : "regular"}
            color={i === 0 ? C.accent : C.textMuted}
            style={{
              fontSize: s(i === 0 ? 17 : 14),
              lineHeight: s(i === 0 ? 24 : 21),
              textAlign: "center",
            }}
          >
            {line}
          </Text>
        ))}
      </View>

      <View
        style={{
          alignSelf: "center",
          backgroundColor: C.onAccent,
          borderRadius: 999,
          paddingHorizontal: s(18),
          paddingVertical: s(8),
        }}
      >
        <Text weight="semibold" color={C.accent} style={{ fontSize: s(14), lineHeight: s(20) }}>
          {t("cardCta")}
        </Text>
      </View>
    </View>
  );
}

/** Opens a sheet with the card and shares it as a picture (with the text where that's possible). */
export function ShareButton({
  data,
  message,
  title,
  variant = "secondary",
}: {
  data: ShareCardData;
  /** Text sent with the picture (a link or code), on targets that take both. */
  message?: string;
  title?: string;
  variant?: "primary" | "secondary" | "ghost";
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        title={title ?? t("share")}
        icon="share-social-outline"
        variant={variant}
        onPress={() => setOpen(true)}
      />
      <ShareSheet visible={open} onClose={() => setOpen(false)} data={data} message={message} />
    </>
  );
}

export function ShareSheet({
  visible,
  onClose,
  data,
  message,
}: {
  visible: boolean;
  onClose: () => void;
  data: ShareCardData;
  message?: string;
}) {
  const { t } = useT();
  const screen = useWindowDimensions();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The sheet's own padding is 20 on each side; leave room for the buttons below the card.
  const width = Math.min(W, screen.width - 40, Math.floor(((screen.height - 260) * 4) / 5));

  async function share() {
    setBusy(true);
    setFailed(false);
    try {
      if (Platform.OS === "web") await shareOnWeb(ref, message);
      else await shareOnPhone(ref, t("shareCardTitle"), message);
      onClose();
    } catch (error) {
      // Closing the share menu is not a failure.
      if (!(error instanceof Error && error.name === "AbortError")) setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose}>
      <Text variant="heading" weight="semibold">
        {t("shareCardTitle")}
      </Text>
      <View
        ref={ref}
        collapsable={false}
        style={{ alignSelf: "center", borderRadius: 12, overflow: "hidden" }}
      >
        <ShareCard data={data} width={width} />
      </View>
      {failed ? <Text color={colors.light.wrong}>{t("shareFailed")}</Text> : null}
      <Button title={t("share")} icon="share-social-outline" loading={busy} onPress={share} />
      <Button title={t("close")} variant="ghost" onPress={onClose} />
    </Sheet>
  );
}

async function shareOnPhone(
  ref: RefObject<ComponentRef<typeof View> | null>,
  title: string,
  message?: string,
) {
  const uri = await captureRef(ref, { format: "png", result: "tmpfile", ...OUT });
  try {
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: "image/png",
        dialogTitle: title,
        UTI: "public.png",
      });
    } else if (message) {
      await Share.share({ message });
    }
  } finally {
    releaseCapture(uri);
  }
}

/** Browsers: the system share sheet with the picture where supported, otherwise a download. */
async function shareOnWeb(ref: RefObject<ComponentRef<typeof View> | null>, message?: string) {
  const dataUri = await captureRef(ref, { format: "png", result: "data-uri", ...OUT });
  const blob = await (await fetch(dataUri)).blob();
  const file = new File([blob], "examprep.png", { type: "image/png" });
  const payload = { files: [file], text: message };
  if (typeof navigator.canShare === "function" && navigator.canShare(payload)) {
    await navigator.share(payload);
    return;
  }
  const link = document.createElement("a");
  link.href = dataUri;
  link.download = "examprep.png";
  link.click();
}
