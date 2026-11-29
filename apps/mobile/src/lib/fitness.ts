import { clock } from "@examprep/shared/track";

import { useT } from "@/i18n/index.ts";

import { api, Offline } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";
import type { FitnessKind, LogKind, WorkoutResult } from "./types.ts";

/** A workout waiting to reach the server (kept on the phone until it does). */
type Pending =
  | { type: "activity"; body: { clientId: string } & Record<string, unknown> }
  | { type: "log"; body: { clientId: string } & Record<string, unknown> };

const KEY = "outbox.fitness";

function pending(): Pending[] {
  return readJson<Pending[]>(KEY) ?? [];
}

function save(list: Pending[]) {
  writeJson(KEY, list.length ? list : null);
}

const path = (p: Pending) => (p.type === "activity" ? "/fitness/activities" : "/fitness/logs");

/** Sends a workout; offline, it stays queued and null comes back. */
async function send(item: Pending): Promise<WorkoutResult | null> {
  save([...pending().filter((p) => p.body.clientId !== item.body.clientId), item]);
  try {
    const result = await api<WorkoutResult>(path(item), { method: "POST", body: item.body });
    save(pending().filter((p) => p.body.clientId !== item.body.clientId));
    return result;
  } catch (error) {
    if (error instanceof Offline) return null;
    // Refused (e.g. an impossible value): don't keep retrying it.
    save(pending().filter((p) => p.body.clientId !== item.body.clientId));
    throw error;
  }
}

export function saveActivity(body: { clientId: string } & Record<string, unknown>) {
  return send({ type: "activity", body });
}

export function saveLog(kind: LogKind, value: number) {
  const now = new Date();
  return send({
    type: "log",
    body: {
      clientId: `log-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
      kind,
      value,
      loggedAt: now.toISOString(),
    },
  });
}

let flushing = false;

/** Sends queued workouts (on start and when the app comes back). */
export async function flushFitness(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of pending()) {
      try {
        await api(path(item), { method: "POST", body: item.body });
        sent += 1;
      } catch (error) {
        if (error instanceof Offline) break;
      }
      save(pending().filter((p) => p.body.clientId !== item.body.clientId));
    }
  } finally {
    flushing = false;
  }
  return sent;
}

export const queuedWorkouts = () => pending().length;

// ---- Units ------------------------------------------------------------------------------------

export const ACTIVITY_KINDS = ["RUN", "WALK", "CYCLE"] as const;
export const LOG_KINDS: LogKind[] = [
  "PULL_UPS",
  "PUSH_UPS",
  "SIT_UPS",
  "SQUATS",
  "SKIPPING",
  "LONG_JUMP",
  "HIGH_JUMP",
  "PLANK",
];

export type Unit = "REPS" | "CM" | "SECONDS" | "METRES";

export function unitOf(kind: FitnessKind): Unit {
  if (kind === "LONG_JUMP" || kind === "HIGH_JUMP") return "CM";
  if (kind === "PLANK") return "SECONDS";
  if (kind === "RUN" || kind === "WALK" || kind === "CYCLE") return "METRES";
  return "REPS";
}

/** Jumps are "best of"; reps and seconds add up through the day. */
export const isBestOf = (kind: FitnessKind) => unitOf(kind) === "CM";

export const km = (metres: number) =>
  (Math.round(metres / 100) / 10).toFixed(metres >= 100_000 ? 0 : 1);

/** Step for the ± buttons, and where they start. */
export const STEP: Record<LogKind, { step: number; start: number }> = {
  PULL_UPS: { step: 1, start: 5 },
  PUSH_UPS: { step: 1, start: 15 },
  SIT_UPS: { step: 1, start: 20 },
  SQUATS: { step: 1, start: 20 },
  SKIPPING: { step: 10, start: 100 },
  LONG_JUMP: { step: 5, start: 300 },
  HIGH_JUMP: { step: 5, start: 110 },
  PLANK: { step: 5, start: 60 },
};

/** A value in its unit, for people: "3.6 m", "12", "1:30", "2.4 km". */
export function useFormatValue() {
  const { t } = useT();
  return (kind: FitnessKind, value: number | null | undefined) => {
    if (value === null || value === undefined) return "—";
    switch (unitOf(kind)) {
      case "CM":
        return t("unitMetres", { n: (value / 100).toFixed(2).replace(/0$/, "") });
      case "SECONDS":
        return clock(value);
      case "METRES":
        return t("unitKm", { n: km(value) });
      default:
        return t("unitReps", { n: value });
    }
  };
}
