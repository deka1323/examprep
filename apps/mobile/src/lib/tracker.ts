import {
  addFix,
  bestEfforts,
  emptyTrack,
  encodePolyline,
  thin,
  type Fix,
  type Track,
  type TrackPoint,
} from "@examprep/shared/track";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { create } from "zustand";

import { translate } from "@/i18n/index.ts";

import { isExpoGo } from "./expo-go.ts";
import { saveActivity } from "./fitness.ts";
import { useSettings } from "./settings.ts";
import { readJson, writeJson } from "./storage.ts";
import type { ActivityKind, WorkoutResult } from "./types.ts";

export const LOCATION_TASK = "examprep-workout-location";
const CURRENT = "workout.current";
const LAST = "workout.last";

/** Distances the summary and the server know best efforts for (plus any PET distance). */
export const EFFORT_DISTANCES = [400, 800, 1000, 1600, 2400, 5000, 10000];

/**
 * How the route is measured. "background": a foreground service keeps GPS going with the screen
 * off (needs "allow all the time"). "screen": only while this screen is open (it stays awake).
 * "stopwatch": no GPS; time only, distance typed at the end (laps of a track, Expo Go).
 */
export type TrackingMode = "background" | "screen" | "stopwatch";
export type GpsState = "searching" | "good" | "weak";

interface Current {
  id: string;
  kind: ActivityKind;
  mode: TrackingMode;
  startedAt: number;
  status: "running" | "paused";
  /** Time spent paused by the student (not auto-pause), for the stopwatch. */
  pausedMs: number;
  pausedAt: number | null;
  /** The next fix starts a new stretch (after a pause): no distance across the gap. */
  anchorNext: boolean;
  track: Track;
}

export interface FinishedWorkout {
  clientId: string;
  kind: ActivityKind;
  source: "GPS" | "STOPWATCH";
  startedAt: string;
  movingSeconds: number;
  elapsedSeconds: number;
  distanceM: number;
  splits: number[];
  bestEfforts: Record<string, number>;
  points: Array<{ lat: number; lng: number }>;
  /** Set once the server has it: its id and anything it unlocked. */
  saved: { id: string; flagged: boolean } | null;
  result: WorkoutResult | null;
}

interface WorkoutStore {
  current: Current | null;
  gps: GpsState;
  accuracy: number | null;
  error: string | null;
  start: (
    kind: ActivityKind,
    mode?: "gps" | "stopwatch",
    askBackground?: boolean,
  ) => Promise<TrackingMode | null>;
  pause: () => void;
  resume: () => void;
  /** Ends the workout and saves it; null if it was too short to keep. */
  finish: (typedDistanceM?: number) => Promise<FinishedWorkout | null>;
  discard: () => Promise<void>;
  addFixes: (fixes: Fix[]) => void;
}

let lastWrite = 0;
let subscription: Location.LocationSubscription | null = null;

/** Saves the workout in progress, at most every 10 s (it survives the app being closed). */
function persist(current: Current | null, force = false) {
  const now = Date.now();
  if (!force && now - lastWrite < 10_000) return;
  lastWrite = now;
  writeJson(CURRENT, current);
}

const t = (key: Parameters<typeof translate>[1]) =>
  translate(useSettings.getState().appLanguage, key);

const SCREEN_OFF_DECLINED = "workout.screenOffDeclined";

/** Whether this install can measure with the screen off at all. */
const backgroundPossible = async () =>
  Platform.OS !== "web" && !isExpoGo && (await TaskManager.isAvailableAsync().catch(() => false));

/**
 * Google Play: before Android asks for location "all the time", the app must say itself what it
 * collects and why. "ask" = show that notice before starting; "declined" = the student said no
 * earlier (offer it again, don't insist); "none" = already allowed, or Android won't ask again.
 */
export async function screenOffNotice(): Promise<"ask" | "declined" | "none"> {
  if (!(await backgroundPossible())) return "none";
  const bg = await Location.getBackgroundPermissionsAsync().catch(() => null);
  if (!bg || bg.granted || !bg.canAskAgain) return "none";
  return readJson<boolean>(SCREEN_OFF_DECLINED) ? "declined" : "ask";
}

export const answerScreenOffNotice = (accepted: boolean) =>
  writeJson(SCREEN_OFF_DECLINED, !accepted);

/** `askBackground`: the student has just accepted the notice above. */
async function startGps(
  kind: ActivityKind,
  askBackground: boolean,
): Promise<TrackingMode | "denied"> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return "denied";
  const options = {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 2000,
    distanceInterval: kind === "CYCLE" ? 8 : 4,
  };
  if (await backgroundPossible()) {
    // Android needs both permissions for tracking with the screen off. It is only asked for after
    // the notice; otherwise just used if already allowed.
    const bg = await (
      askBackground
        ? Location.requestBackgroundPermissionsAsync()
        : Location.getBackgroundPermissionsAsync()
    ).catch(() => null);
    if (bg?.granted) {
      if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false))
        await Location.stopLocationUpdatesAsync(LOCATION_TASK);
      await Location.startLocationUpdatesAsync(LOCATION_TASK, {
        ...options,
        activityType: Location.ActivityType.Fitness,
        showsBackgroundLocationIndicator: true,
        pausesUpdatesAutomatically: false,
        foregroundService: {
          notificationTitle: t("runNotification"),
          notificationBody: t("runNotificationBody"),
          notificationColor: "#17683B",
          killServiceOnDestroy: false,
        },
      });
      return "background";
    }
  }
  subscription = await Location.watchPositionAsync(options, (location) =>
    useWorkout.getState().addFixes([toFix(location)]),
  );
  return "screen";
}

async function stopGps() {
  subscription?.remove();
  subscription = null;
  if (Platform.OS === "web" || isExpoGo) return;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false))
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
}

function toFix(location: Location.LocationObject): Fix {
  return {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    t: location.timestamp,
    acc: location.coords.accuracy ?? null,
  };
}

const newId = () => `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const useWorkout = create<WorkoutStore>((set, get) => ({
  current: readJson<Current>(CURRENT),
  gps: "searching",
  accuracy: null,
  error: null,

  start: async (kind, mode = "gps", askBackground = false) => {
    if (get().current) return get().current!.mode;
    set({ error: null, gps: "searching", accuracy: null });
    let tracking: TrackingMode = "stopwatch";
    if (mode === "gps") {
      const started = await startGps(kind, askBackground).catch(() => "denied" as const);
      if (started === "denied") {
        set({ error: t("runPermission") });
        return null;
      }
      tracking = started;
    }
    const current: Current = {
      id: newId(),
      kind,
      mode: tracking,
      startedAt: Date.now(),
      status: "running",
      pausedMs: 0,
      pausedAt: null,
      anchorNext: false,
      track: emptyTrack(kind),
    };
    set({ current });
    persist(current, true);
    return tracking;
  },

  pause: () => {
    const current = get().current;
    if (!current || current.status === "paused") return;
    const next = { ...current, status: "paused" as const, pausedAt: Date.now() };
    set({ current: next });
    persist(next, true);
  },

  resume: () => {
    const current = get().current;
    if (!current || current.status === "running") return;
    const pausedFor = current.pausedAt ? Date.now() - current.pausedAt : 0;
    const next = {
      ...current,
      status: "running" as const,
      pausedAt: null,
      pausedMs: current.pausedMs + pausedFor,
      anchorNext: true,
    };
    set({ current: next });
    persist(next, true);
  },

  addFixes: (fixes) => {
    let current = get().current;
    if (!current || fixes.length === 0) return;
    const latest = fixes.at(-1)!;
    const accuracy = latest.acc;
    const gps: GpsState = accuracy !== null && accuracy <= 20 ? "good" : "weak";
    if (current.status === "paused" || current.mode === "stopwatch") {
      set({ gps, accuracy });
      return;
    }
    let track = current.track;
    for (const fix of fixes) {
      if (current.anchorNext && track.points.length > 0) {
        // A new stretch after a pause: no distance or time across the gap.
        if (fix.acc !== null && fix.acc > 25) continue;
        const last = track.points.at(-1)!;
        const anchor: TrackPoint = { lat: fix.lat, lng: fix.lng, t: fix.t, d: last.d, m: last.m };
        track = { ...track, points: [...track.points, anchor] };
        current = { ...current, anchorNext: false };
        continue;
      }
      track = addFix(track, fix);
    }
    const next = { ...current, track };
    set({ current: next, gps, accuracy });
    persist(next);
  },

  finish: async (typedDistanceM) => {
    const current = get().current;
    if (!current) return null;
    await stopGps();
    const now = Date.now();
    const pausedMs = current.pausedMs + (current.pausedAt ? now - current.pausedAt : 0);
    const elapsedSeconds = Math.max(1, Math.round((now - current.startedAt) / 1000));
    const stopwatch = current.mode === "stopwatch";
    const movingSeconds = stopwatch
      ? Math.max(1, Math.round((now - current.startedAt - pausedMs) / 1000))
      : Math.max(1, Math.round(current.track.movingMs / 1000));
    const distanceM = Math.round(stopwatch ? (typedDistanceM ?? 0) : current.track.distanceM);
    set({ current: null, gps: "searching" });
    writeJson(CURRENT, null);
    if (distanceM < 50 || movingSeconds < 30) return null;
    const points = current.track.points;
    const workout: FinishedWorkout = {
      clientId: current.id,
      kind: current.kind,
      source: stopwatch ? "STOPWATCH" : "GPS",
      startedAt: new Date(current.startedAt).toISOString(),
      movingSeconds,
      elapsedSeconds: Math.max(elapsedSeconds, movingSeconds),
      distanceM,
      splits: stopwatch ? [] : current.track.splits,
      bestEfforts:
        current.kind === "RUN" && !stopwatch ? bestEfforts(points, EFFORT_DISTANCES) : {},
      points: thin(points, 1500).map((p) => ({ lat: p.lat, lng: p.lng })),
      saved: null,
      result: null,
    };
    if (stopwatch && current.kind === "RUN" && EFFORT_DISTANCES.includes(distanceM))
      workout.bestEfforts = { [String(distanceM)]: movingSeconds };
    writeJson(LAST, workout);
    try {
      const result = await saveActivity({
        clientId: workout.clientId,
        kind: workout.kind,
        source: workout.source,
        startedAt: workout.startedAt,
        movingSeconds: workout.movingSeconds,
        elapsedSeconds: workout.elapsedSeconds,
        distanceM: workout.distanceM,
        polyline: workout.points.length > 1 ? encodePolyline(workout.points) : null,
        splits: workout.splits.length ? workout.splits : null,
        bestEfforts: Object.keys(workout.bestEfforts).length ? workout.bestEfforts : null,
      });
      if (result) {
        const saved = result as WorkoutResult & { activity?: { id: string; flagged: boolean } };
        workout.result = { streak: saved.streak, milestones: saved.milestones };
        workout.saved = saved.activity
          ? { id: saved.activity.id, flagged: saved.activity.flagged }
          : null;
        writeJson(LAST, workout);
      }
    } catch {
      // Refused by the server: the summary still shows it; nothing to retry.
    }
    return workout;
  },

  discard: async () => {
    await stopGps();
    set({ current: null, gps: "searching" });
    writeJson(CURRENT, null);
  },
}));

export const lastWorkout = () => readJson<FinishedWorkout>(LAST);

/** After the app was closed mid-workout: keep listening (screen mode needs a new watcher). */
export async function resumeTracking() {
  const current = useWorkout.getState().current;
  if (!current || current.mode !== "screen" || subscription) return;
  const fg = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (!fg?.granted) return;
  subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2000, distanceInterval: 4 },
    (location) => useWorkout.getState().addFixes([toFix(location)]),
  );
}

// Background fixes arrive here, even with the screen off (defined at module load, as required).
if (Platform.OS !== "web" && !isExpoGo) {
  try {
    TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
      LOCATION_TASK,
      async ({ data, error }) => {
        if (error || !data) return;
        useWorkout.getState().addFixes(data.locations.map(toFix));
      },
    );
  } catch {
    // Task manager unavailable in this build: the screen mode still works.
  }
}
