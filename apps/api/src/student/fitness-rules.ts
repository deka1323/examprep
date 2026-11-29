/**
 * Fitness rules, kept pure: what each exercise is measured in, what counts as humanly possible,
 * milestones, and how ready a student is for an exam's physical test.
 */

export const ACTIVITY_KINDS = ["RUN", "WALK", "CYCLE"] as const;
export const LOG_KINDS = [
  "PULL_UPS",
  "PUSH_UPS",
  "SIT_UPS",
  "SQUATS",
  "SKIPPING",
  "LONG_JUMP",
  "HIGH_JUMP",
  "PLANK",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type LogKind = (typeof LOG_KINDS)[number];
export type FitnessKind = ActivityKind | LogKind;

/** What a log's value means. Jumps are "best of", the rest add up over the day. */
export const LOG_UNIT: Record<LogKind, "REPS" | "CM" | "SECONDS"> = {
  PULL_UPS: "REPS",
  PUSH_UPS: "REPS",
  SIT_UPS: "REPS",
  SQUATS: "REPS",
  SKIPPING: "REPS",
  LONG_JUMP: "CM",
  HIGH_JUMP: "CM",
  PLANK: "SECONDS",
};

/** Above these a single log is a typo, not a set. */
export const LOG_MAX: Record<LogKind, number> = {
  PULL_UPS: 200,
  PUSH_UPS: 1000,
  SIT_UPS: 1000,
  SQUATS: 1000,
  SKIPPING: 10000,
  LONG_JUMP: 900,
  HIGH_JUMP: 260,
  PLANK: 3600,
};

export const isBestOf = (kind: LogKind) => LOG_UNIT[kind] === "CM";

/** Average speeds (m/s) no one sustains on foot or by bicycle: likely a vehicle. */
export const MAX_SPEED: Record<ActivityKind, number> = { RUN: 7, WALK: 3, CYCLE: 20 };

/** Distances the phone reports best efforts for (metres). PET distances are added to these. */
export const EFFORT_DISTANCES = [400, 800, 1000, 1600, 2400, 5000, 10000] as const;

export function isPlausible(input: {
  kind: ActivityKind;
  distanceM: number;
  movingSeconds: number;
  bestEfforts: Record<string, number> | null;
}): boolean {
  if (input.movingSeconds > 0 && input.distanceM / input.movingSeconds > MAX_SPEED[input.kind])
    return false;
  // A best effort can't be faster than the limit either (sprints over a short distance allowed
  // a little more: up to 1.4×).
  for (const [distance, seconds] of Object.entries(input.bestEfforts ?? {})) {
    const metres = Number(distance);
    const limit = MAX_SPEED[input.kind] * (metres <= 800 ? 1.4 : 1);
    if (!(seconds > 0) || metres / seconds > limit || metres > input.distanceM + 50) return false;
  }
  return true;
}

// ---- Milestones -------------------------------------------------------------------------------

export type MilestoneMeasure =
  /** One activity at least this long (metres). */
  | "DISTANCE"
  /** A best effort over `effort` metres within this many seconds. */
  | "EFFORT"
  /** This much in one day (summed reps / seconds). */
  | "DAY_TOTAL"
  /** A single attempt at least this good (cm, seconds). */
  | "SINGLE"
  /** Total distance this week (metres, Monday to Sunday). */
  | "WEEK_DISTANCE"
  /** Anything logged at all. */
  | "ANY";

export interface Milestone {
  code: string;
  kind: FitnessKind | null;
  measure: MilestoneMeasure;
  threshold: number;
  effort?: number;
}

export const MILESTONES: Milestone[] = [
  { code: "FIRST_WORKOUT", kind: null, measure: "ANY", threshold: 1 },
  { code: "RUN_1K", kind: "RUN", measure: "DISTANCE", threshold: 1000 },
  { code: "RUN_5K", kind: "RUN", measure: "DISTANCE", threshold: 5000 },
  { code: "RUN_10K", kind: "RUN", measure: "DISTANCE", threshold: 10000 },
  { code: "RUN_1600_UNDER_8", kind: "RUN", measure: "EFFORT", effort: 1600, threshold: 480 },
  { code: "RUN_1600_UNDER_7", kind: "RUN", measure: "EFFORT", effort: 1600, threshold: 420 },
  { code: "RUN_1600_UNDER_6", kind: "RUN", measure: "EFFORT", effort: 1600, threshold: 360 },
  { code: "RUN_WEEK_20K", kind: "RUN", measure: "WEEK_DISTANCE", threshold: 20000 },
  { code: "WALK_10K", kind: "WALK", measure: "DISTANCE", threshold: 10000 },
  { code: "CYCLE_20K", kind: "CYCLE", measure: "DISTANCE", threshold: 20000 },
  { code: "CYCLE_50K", kind: "CYCLE", measure: "DISTANCE", threshold: 50000 },
  { code: "PULL_UPS_DAY_10", kind: "PULL_UPS", measure: "DAY_TOTAL", threshold: 10 },
  { code: "PULL_UPS_DAY_20", kind: "PULL_UPS", measure: "DAY_TOTAL", threshold: 20 },
  { code: "PUSH_UPS_DAY_50", kind: "PUSH_UPS", measure: "DAY_TOTAL", threshold: 50 },
  { code: "PUSH_UPS_DAY_100", kind: "PUSH_UPS", measure: "DAY_TOTAL", threshold: 100 },
  { code: "SIT_UPS_DAY_50", kind: "SIT_UPS", measure: "DAY_TOTAL", threshold: 50 },
  { code: "SQUATS_DAY_100", kind: "SQUATS", measure: "DAY_TOTAL", threshold: 100 },
  { code: "SKIPPING_DAY_500", kind: "SKIPPING", measure: "DAY_TOTAL", threshold: 500 },
  { code: "LONG_JUMP_3M", kind: "LONG_JUMP", measure: "SINGLE", threshold: 300 },
  { code: "LONG_JUMP_4M", kind: "LONG_JUMP", measure: "SINGLE", threshold: 400 },
  { code: "HIGH_JUMP_1M", kind: "HIGH_JUMP", measure: "SINGLE", threshold: 100 },
  { code: "HIGH_JUMP_1_2M", kind: "HIGH_JUMP", measure: "SINGLE", threshold: 120 },
  { code: "PLANK_2MIN", kind: "PLANK", measure: "SINGLE", threshold: 120 },
];

/** What a student has done, as far as milestones care. */
export interface FitnessRecord {
  any: boolean;
  /** Longest single activity per kind (metres). */
  longest: Partial<Record<ActivityKind, number>>;
  /** Best effort per distance (seconds), running only. */
  efforts: Record<string, number>;
  /** This week's distance per kind (metres). */
  week: Partial<Record<ActivityKind, number>>;
  /** Today's summed totals per log kind. */
  today: Partial<Record<LogKind, number>>;
  /** Best single attempt per log kind. */
  best: Partial<Record<LogKind, number>>;
}

/** How far along a milestone is, 0–1 (1 = reached). */
export function milestoneProgress(m: Milestone, r: FitnessRecord): number {
  const ratio = (value: number | undefined) => Math.min(1, (value ?? 0) / m.threshold);
  switch (m.measure) {
    case "ANY":
      return r.any ? 1 : 0;
    case "DISTANCE":
      return ratio(r.longest[m.kind as ActivityKind]);
    case "WEEK_DISTANCE":
      return ratio(r.week[m.kind as ActivityKind]);
    case "EFFORT": {
      const seconds = r.efforts[String(m.effort)];
      return seconds ? Math.min(1, m.threshold / seconds) : 0;
    }
    case "DAY_TOTAL":
      return ratio(r.today[m.kind as LogKind]);
    case "SINGLE":
      return ratio(r.best[m.kind as LogKind]);
  }
}

/** Milestones reached now that weren't before. */
export function newMilestones(r: FitnessRecord, achieved: Set<string>): string[] {
  return MILESTONES.filter((m) => !achieved.has(m.code) && milestoneProgress(m, r) >= 1).map(
    (m) => m.code,
  );
}

/** The next few milestones to aim for: unfinished, the closest first. */
export function nextMilestones(r: FitnessRecord, achieved: Set<string>, limit = 4) {
  return MILESTONES.filter((m) => !achieved.has(m.code))
    .map((m) => ({ ...m, progress: milestoneProgress(m, r) }))
    .filter((m) => m.progress < 1)
    .sort((a, b) => b.progress - a.progress)
    .slice(0, limit);
}

// ---- Physical test readiness ------------------------------------------------------------------

export interface Standard {
  kind: FitnessKind;
  distanceM: number | null;
  maxSeconds: number | null;
  minValue: number | null;
}

/**
 * The student's best against one standard. Timed distances use the best effort at exactly that
 * distance, or a whole activity at least that long scaled to it (its average pace: a
 * cautious guess, since pace over a shorter distance is usually faster).
 */
export function bestFor(
  standard: Standard,
  activities: Array<{
    kind: string;
    distanceM: number;
    movingSeconds: number;
    bestEfforts: Record<string, number> | null;
  }>,
  best: Partial<Record<LogKind, number>>,
): number | null {
  if (standard.distanceM !== null && standard.maxSeconds !== null) {
    let fastest: number | null = null;
    for (const a of activities) {
      if (a.kind !== standard.kind) continue;
      const exact = a.bestEfforts?.[String(standard.distanceM)];
      const scaled =
        a.distanceM >= standard.distanceM && a.distanceM > 0
          ? Math.round((a.movingSeconds * standard.distanceM) / a.distanceM)
          : null;
      for (const seconds of [exact, scaled]) {
        if (seconds && (fastest === null || seconds < fastest)) fastest = seconds;
      }
    }
    return fastest;
  }
  return best[standard.kind as LogKind] ?? null;
}

/** 0–1: how close the best is to the standard (1 = meets it). */
export function standardRatio(standard: Standard, best: number | null): number {
  if (best === null || best <= 0) return 0;
  if (standard.maxSeconds !== null && standard.distanceM !== null)
    return Math.min(1, standard.maxSeconds / best);
  if (standard.minValue) return Math.min(1, best / standard.minValue);
  return 0;
}

/** Overall readiness, 0–100: the average over the test's events. */
export function readiness(ratios: number[]): number {
  if (ratios.length === 0) return 0;
  return Math.round((ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100);
}

/** Monday of the IST week containing a date (YYYY-MM-DD). */
export function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

/** The date `n` days before a date (YYYY-MM-DD). */
export function daysBefore(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
