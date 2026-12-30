import Constants from "expo-constants";
import { Linking, Platform } from "react-native";
import { create } from "zustand";

import { api, onUpgradeRequired, UpgradeRequired } from "./api.ts";
import { APP_BUILD } from "./config.ts";
import { isExpoGo } from "./expo-go.ts";
import { storage } from "./storage.ts";

/**
 * Keeping the app up to date. Three things, all driven by the releases recorded in the admin
 * panel (/v1/meta):
 *  - a build below the minimum gets 426 on any request and shows "Please update" instead of the
 *    app (it can't work against today's API);
 *  - a newer release is offered with Google Play's in-app update (Play's own screen, the download
 *    happens inside the app), or by opening the Play Store page where that isn't available.
 *    "Later" asks again after a few days;
 *  - after an update, the new release's notes show once as "What's new".
 * Changes that are only JavaScript and images also arrive over the air, between releases, from our
 * own server (apps/api/src/ota).
 */

export interface ReleaseNotes {
  build: number;
  version: string;
  notesEn: string | null;
  notesAs: string | null;
}

interface Meta {
  minSupportedBuild: number | null;
  latest: { build: number; version: string } | null;
  whatsNew: ReleaseNotes[];
}

interface Available {
  build: number;
  version: string;
  /** play: Play's in-app update flow; store: open the Play Store page. */
  via: "play" | "store";
}

interface UpdateState {
  /** This build is no longer supported. */
  blocked: boolean;
  available: Available | null;
  whatsNew: ReleaseNotes[];
}

export const useUpdates = create<UpdateState>(() => ({
  blocked: false,
  available: null,
  whatsNew: [],
}));

onUpgradeRequired(() => useUpdates.setState({ blocked: true }));

/** The build whose "What's new" was last dealt with (missing on a fresh install). */
const SEEN_KEY = "updates.seenBuild";
/** "Later" on an offered build: { build, until }. */
const SNOOZE_KEY = "updates.snooze";
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;

const PACKAGE = Constants.expoConfig?.android?.package ?? "com.jagoronapp.app";

// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- loaded lazily below
type InAppUpdates = typeof import("expo-in-app-updates");

/** Play's in-app updates, where the native module exists (not in Expo Go, not on the web). */
function inAppUpdates(): InAppUpdates | null {
  if (Platform.OS !== "android" || isExpoGo) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-in-app-updates") as InAppUpdates;
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- loaded lazily below
type OtaUpdates = typeof import("expo-updates");

/** Over-the-air updates, in the builds that have them (app.config.ts). */
function otaUpdates(): OtaUpdates | null {
  if (Platform.OS !== "android" || isExpoGo) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const updates = require("expo-updates") as OtaUpdates;
    return updates.isEnabled ? updates : null;
  } catch {
    return null;
  }
}

/** The over-the-air update running now, shortened for support; null on the installed code. */
export function runningUpdate(): string | null {
  const updates = otaUpdates();
  return updates && !updates.isEmbeddedLaunch ? (updates.updateId?.slice(0, 8) ?? null) : null;
}

const OTA_EVERY_MS = 30 * 60 * 1000;
/** The app itself looks for an update when it starts. */
let lastOta = Date.now();

/**
 * Phones keep the app in memory for days, so also look when it comes back to the foreground. The
 * update only downloads here; it starts the next time the app opens, never under the student.
 */
async function downloadOta(): Promise<void> {
  if (Date.now() - lastOta < OTA_EVERY_MS) return;
  lastOta = Date.now();
  const updates = otaUpdates();
  if (!updates) return;
  try {
    const found = await updates.checkForUpdateAsync();
    if (found.isAvailable || found.isRollBackToEmbedded) await updates.fetchUpdateAsync();
  } catch {
    // Offline, or the server is busy: next time.
  }
}

let lastCheck = 0;

/**
 * Asks the API about releases. Called on launch and when the app comes back to the foreground
 * (at most every ten minutes unless `force`). Offline, nothing changes.
 */
export async function checkForUpdates({ force = false } = {}): Promise<void> {
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return;
  lastCheck = Date.now();

  void downloadOta();

  const seenRaw = storage.getString(SEEN_KEY);
  if (seenRaw === undefined) {
    // A fresh install has nothing new to tell.
    storage.set(SEEN_KEY, String(APP_BUILD));
  }
  const seen = seenRaw === undefined ? APP_BUILD : Number(seenRaw);
  const since = seen < APP_BUILD ? `?since=${seen}` : "";

  let meta: Meta;
  try {
    meta = await api<Meta>(`/meta${since}`);
  } catch (error) {
    if (error instanceof UpgradeRequired) useUpdates.setState({ blocked: true });
    return;
  }

  const blocked = meta.minSupportedBuild !== null && APP_BUILD < meta.minSupportedBuild;
  if (seen < APP_BUILD && meta.whatsNew.length === 0) storage.set(SEEN_KEY, String(APP_BUILD));
  useUpdates.setState({
    blocked,
    whatsNew: seen < APP_BUILD ? meta.whatsNew : [],
  });
  if (!blocked) useUpdates.setState({ available: await offer(meta.latest) });
}

/** What to offer for the newest release, if anything. */
async function offer(latest: Meta["latest"]): Promise<Available | null> {
  if (Platform.OS !== "android" || !latest || latest.build <= APP_BUILD) return null;
  const snooze = storage.getString(SNOOZE_KEY);
  if (snooze) {
    const { build, until } = JSON.parse(snooze) as { build: number; until: number };
    if (build === latest.build && Date.now() < until) return null;
  }
  const play = inAppUpdates();
  if (!play) return { ...latest, via: "store" };
  try {
    const info = await play.checkForUpdate();
    // Play hasn't reached this phone yet (staged rollout, or the Play Store hasn't refreshed):
    // there would be nothing to install, so don't ask.
    if (!info.updateAvailable) return null;
    return { ...latest, via: "play" };
  } catch {
    // Not installed from Play (a test build), or Play is unavailable: send them to the page.
    return { ...latest, via: "store" };
  }
}

/** Opens the app's Play Store page. */
export async function openStore(): Promise<void> {
  try {
    await Linking.openURL(`market://details?id=${PACKAGE}`);
  } catch {
    await Linking.openURL(`https://play.google.com/store/apps/details?id=${PACKAGE}`);
  }
}

/** Starts the update the student agreed to: Play's full-screen flow, else the Play Store. */
export async function startUpdate(): Promise<void> {
  const play = inAppUpdates();
  if (play) {
    try {
      if (await play.startUpdate(true)) return;
    } catch {
      // Fall through to the Play Store page.
    }
  }
  await openStore();
}

/** "Later": don't offer this build again for a few days. */
export function snoozeUpdate(): void {
  const { available } = useUpdates.getState();
  if (available) {
    storage.set(
      SNOOZE_KEY,
      JSON.stringify({ build: available.build, until: Date.now() + SNOOZE_MS }),
    );
  }
  useUpdates.setState({ available: null });
}

/** The "What's new" sheet was read: don't show it again for this build. */
export function dismissWhatsNew(): void {
  storage.set(SEEN_KEY, String(APP_BUILD));
  useUpdates.setState({ whatsNew: [] });
}
