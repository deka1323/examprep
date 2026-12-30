import { useEffect, useState, type ComponentType } from "react";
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

/**
 * A small banner for browse screens (Home, lists). Renders nothing for Pro, on the web, in Expo
 * Go, or when the placement is off; takes no space until an ad has loaded.
 */
export function AdBanner({ placement }: { placement: Extract<Placement, `${string}_BANNER`> }) {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const ads = useAds();
  const on = placementOn(ads, placement) && Boolean(ads.units?.banner);
  const [Banner, setBanner] = useState<{ C: ComponentType<BannerProps>; size: string } | null>(
    null,
  );
  const [loaded, setLoaded] = useState(false);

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
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [on]);

  if (!on || !Banner || !ads.units?.banner) return null;
  return (
    <View
      style={{
        alignItems: "center",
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
        onAdFailedToLoad={() => trackAd(placement, "FAILED")}
        onAdOpened={() => trackAd(placement, "CLICKED")}
      />
    </View>
  );
}
