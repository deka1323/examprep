import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { View } from "react-native";

import { Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { AD_REQUEST, loadAds, placementOn, trackAd, useAds, type Placement } from "@/lib/ads.ts";
import { useTheme } from "@/lib/theme.tsx";

type BannerProps = {
  unitId: string;
  size: string;
  requestOptions: typeof AD_REQUEST;
  onAdLoaded?: () => void;
  onAdFailedToLoad?: () => void;
  onAdOpened?: () => void;
};

/** The "Ad" label plus a typical adaptive banner on a phone. */
const HELD_HEIGHT = 84;

/**
 * A small banner for browse screens (Home, lists). Renders nothing for Pro, on the web, in Expo
 * Go, or when the placement is off; takes no space until an ad has loaded.
 *
 * With a `fallback`, the slot is never empty: the fallback shows wherever no ad can (Pro
 * included), and the ad's space is held while it loads so nothing jumps under a finger.
 */
export function AdBanner({
  placement,
  fallback = null,
}: {
  placement: Extract<Placement, `${string}_BANNER`>;
  fallback?: ReactNode;
}) {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const ads = useAds();
  const on = placementOn(ads, placement) && Boolean(ads.units?.banner);
  const [Banner, setBanner] = useState<{ C: ComponentType<BannerProps>; size: string } | null>(
    null,
  );
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!on) return;
    let active = true;
    loadAds()
      .then((module) => {
        if (active)
          setBanner({
            C: module.BannerAd as unknown as ComponentType<BannerProps>,
            size: module.BannerAdSize.ANCHORED_ADAPTIVE_BANNER,
          });
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [on]);

  const held = fallback ? HELD_HEIGHT : undefined;
  if (!on || !ads.units?.banner || (failed && fallback)) return <>{fallback}</>;
  if (!Banner) return held ? <View style={{ minHeight: held }} /> : null;
  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "flex-end",
        minHeight: held,
        gap: space[1],
        borderRadius: radius.md,
        overflow: "hidden",
      }}
    >
      {loaded ? (
        <Text variant="label" color={c.textMuted}>
          {t("adLabel")}
        </Text>
      ) : null}
      <Banner.C
        unitId={ads.units.banner}
        size={Banner.size}
        requestOptions={AD_REQUEST}
        onAdLoaded={() => {
          setLoaded(true);
          trackAd(placement, "SHOWN");
        }}
        onAdFailedToLoad={() => {
          trackAd(placement, "FAILED");
          // A failed refresh keeps the ad already on screen.
          if (!loaded) setFailed(true);
        }}
        onAdOpened={() => trackAd(placement, "CLICKED")}
      />
    </View>
  );
}
