import { useQuery, type QueryClient } from "@tanstack/react-query";
// Types only: the module is loaded lazily (no native module on the web or in Expo Go).
import type * as GoogleAds from "react-native-google-mobile-ads";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { api } from "./api.ts";
import { isExpoGo } from "./expo-go.ts";
import { readJson, writeJson } from "./storage.ts";

/**
 * Ads for Basic students, kept away from studying:
 *  - never on a question, a note, revision or a live quiz (only the calls below show ads, and
 *    they are only made from results and browse screens);
 *  - banners only on browse screens;
 *  - a full-screen ad only after a finished set, spaced out and capped a day, muted;
 *  - after a long stretch of use, one longer ad as a break, at the next finished set;
 *  - a rewarded ad only when the student asks for more questions.
 * The server decides (GET /ads): Pro students and switched-off ads get `enabled: false`.
 */

export type Placement = "HOME_BANNER" | "LIST_BANNER" | "AFTER_SET" | "SESSION_BREAK" | "REWARDED";
type AdEvent = "REQUESTED" | "SHOWN" | "CLICKED" | "FAILED" | "REWARDED";

export interface AdsView {
  enabled: boolean;
  units?: { banner: string | null; interstitial: string | null; rewarded: string | null };
  placements?: Record<Placement, boolean>;
  afterSetMinGapMinutes?: number;
  afterSetPerDay?: number;
  sessionBreakMinutes?: number;
  rewardedQuestions?: number;
  rewardedLeft?: number;
  daily?: { limit: number | null; used: number; remaining: number | null };
}

/** Real ads exist only in the Android app build (not the web preview, not Expo Go). */
export const adsSupported = Platform.OS === "android" && !isExpoGo;

/**
 * Every ad request asks for non-personalised ads: students may be under 18 and the app can't tell
 * who is, and the privacy policy promises it.
 */
export const AD_REQUEST = { requestNonPersonalizedAdsOnly: true } as const;

type Ads = typeof GoogleAds;
let adsPromise: Promise<Ads> | null = null;

/** The ads SDK, started on first use: muted, and only ads rated for a general audience. */
export function loadAds(): Promise<Ads> {
  adsPromise ??= import("react-native-google-mobile-ads")
    .then(async (module) => {
      const ads = module.default();
      await ads.setRequestConfiguration({
        maxAdContentRating: module.MaxAdContentRating.PG,
      });
      await ads.initialize();
      ads.setAppMuted(true);
      return module;
    })
    .catch((error: unknown) => {
      adsPromise = null;
      throw error;
    });
  return adsPromise;
}

export function useAds() {
  const ads = useQuery({
    queryKey: ["ads"],
    queryFn: () => api<AdsView>("/ads"),
    staleTime: 5 * 60_000,
  });
  return ads.data ?? { enabled: false };
}

/** Whether a placement may show anything for this student on this device. */
export function placementOn(ads: AdsView, placement: Placement) {
  return adsSupported && ads.enabled && Boolean(ads.placements?.[placement]);
}

// ---- Counting what was shown (batched, for the admin report) ----------------------------------

const pending = new Map<string, number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function trackAd(placement: Placement, event: AdEvent) {
  const key = `${placement}:${event}`;
  pending.set(key, (pending.get(key) ?? 0) + 1);
  flushTimer ??= setTimeout(() => void flushAdEvents(), 30_000);
}

export async function flushAdEvents() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (pending.size === 0) return;
  const events = [...pending.entries()].slice(0, 25).map(([key, n]) => {
    const [placement, event] = key.split(":") as [Placement, AdEvent];
    return { placement, event, n: Math.min(n, 50) };
  });
  pending.clear();
  await api("/ads/events", { method: "POST", body: { events } }).catch(() => undefined);
}

// ---- Pacing -------------------------------------------------------------------------------------

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

interface Pace {
  date: string;
  shown: number;
  lastAt: number;
  lastBreakAt: number;
}
const paceKey = "ads-pace";
const readPace = (): Pace => {
  const pace = readJson<Pace>(paceKey);
  return pace && pace.date === today()
    ? pace
    : { date: today(), shown: 0, lastAt: pace?.lastAt ?? 0, lastBreakAt: pace?.lastBreakAt ?? 0 };
};

/** When the current stretch of use began: a pause of 5 minutes or more starts a new one. */
let activeSince = Date.now();
let backgroundAt: number | null = null;
AppState.addEventListener("change", (state) => {
  if (state === "active") {
    if (backgroundAt && Date.now() - backgroundAt > 5 * 60_000) activeSince = Date.now();
    backgroundAt = null;
  } else {
    backgroundAt ??= Date.now();
    void flushAdEvents();
  }
});

/** Loads a full-screen ad and shows it; gives up quietly if it isn't ready in a few seconds. */
async function showInterstitial(unitId: string, placement: Placement) {
  const module = await loadAds();
  const ad = module.InterstitialAd.createForAdRequest(unitId, AD_REQUEST);
  trackAd(placement, "REQUESTED");
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (shown: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe.forEach((u) => u());
      resolve(shown);
    };
    const timer = setTimeout(() => done(false), 5000);
    const unsubscribe = [
      ad.addAdEventListener(module.AdEventType.LOADED, () => {
        clearTimeout(timer);
        ad.show().catch(() => done(false));
      }),
      ad.addAdEventListener(module.AdEventType.OPENED, () => trackAd(placement, "SHOWN")),
      ad.addAdEventListener(module.AdEventType.CLICKED, () => trackAd(placement, "CLICKED")),
      ad.addAdEventListener(module.AdEventType.CLOSED, () => done(true)),
      ad.addAdEventListener(module.AdEventType.ERROR, () => {
        trackAd(placement, "FAILED");
        done(false);
      }),
    ];
    ad.load();
  });
}

/**
 * Called once a practice set, quiz or test is finished (the result screen): the session break if
 * the student has been at it a long while, otherwise the after-set ad if it's been long enough.
 */
export async function adAfterSet(ads: AdsView) {
  const unit = ads.units?.interstitial;
  if (!adsSupported || !ads.enabled || !unit) return;
  const pace = readPace();
  const now = Date.now();
  const breakDue =
    placementOn(ads, "SESSION_BREAK") &&
    now - activeSince >= (ads.sessionBreakMinutes ?? 45) * 60_000 &&
    now - pace.lastBreakAt >= (ads.sessionBreakMinutes ?? 45) * 60_000;
  const afterSetDue =
    placementOn(ads, "AFTER_SET") &&
    pace.shown < (ads.afterSetPerDay ?? 5) &&
    now - pace.lastAt >= (ads.afterSetMinGapMinutes ?? 10) * 60_000;
  if (!breakDue && !afterSetDue) return;
  const placement = breakDue ? "SESSION_BREAK" : "AFTER_SET";
  try {
    const shown = await showInterstitial(unit, placement);
    if (!shown) return;
    writeJson(paceKey, {
      ...pace,
      shown: pace.shown + 1,
      lastAt: Date.now(),
      lastBreakAt: breakDue ? Date.now() : pace.lastBreakAt,
    } satisfies Pace);
    if (breakDue) activeSince = Date.now();
  } catch {
    // No ad is fine.
  }
}

/**
 * A rewarded ad the student chose to watch. AdMob tells the server (signed), which adds the
 * questions; the app only refreshes. Resolves "EARNED" when the ad was watched to the end.
 */
export async function watchRewarded(
  ads: AdsView,
  userId: string,
  queryClient: QueryClient,
): Promise<"EARNED" | "CLOSED" | "FAILED"> {
  const unit = ads.units?.rewarded;
  if (!adsSupported || !unit) return "FAILED";
  const module = await loadAds();
  const ad = module.RewardedAd.createForAdRequest(unit, {
    ...AD_REQUEST,
    serverSideVerificationOptions: { userId },
  });
  trackAd("REWARDED", "REQUESTED");
  const result = await new Promise<"EARNED" | "CLOSED" | "FAILED">((resolve) => {
    let earned = false;
    const timer = setTimeout(() => resolve("FAILED"), 15_000);
    const unsubscribe = [
      ad.addAdEventListener(module.RewardedAdEventType.LOADED, () => {
        clearTimeout(timer);
        ad.show().catch(() => resolve("FAILED"));
      }),
      ad.addAdEventListener(module.AdEventType.OPENED, () => trackAd("REWARDED", "SHOWN")),
      ad.addAdEventListener(module.AdEventType.CLICKED, () => trackAd("REWARDED", "CLICKED")),
      ad.addAdEventListener(module.RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
        trackAd("REWARDED", "REWARDED");
      }),
      ad.addAdEventListener(module.AdEventType.CLOSED, () => {
        unsubscribe.forEach((u) => u());
        resolve(earned ? "EARNED" : "CLOSED");
      }),
      ad.addAdEventListener(module.AdEventType.ERROR, () => {
        clearTimeout(timer);
        trackAd("REWARDED", "FAILED");
        unsubscribe.forEach((u) => u());
        resolve("FAILED");
      }),
    ];
    ad.load();
  });
  if (result === "EARNED") {
    // AdMob's callback reaches the server within a few seconds.
    await new Promise((r) => setTimeout(r, 2500));
    await queryClient.invalidateQueries();
  }
  return result;
}

/** For result screens: once the student has seen the score, maybe one full-screen ad. */
export function useAdAfterSet() {
  const ads = useAds();
  const enabled = ads.enabled;
  useEffect(() => {
    if (!enabled || shownForScreen) return;
    shownForScreen = true;
    const timer = setTimeout(() => void adAfterSet(ads), 1500);
    return () => {
      clearTimeout(timer);
      shownForScreen = false;
    };
    // Once per result screen.
  }, [enabled]);
}
let shownForScreen = false;
