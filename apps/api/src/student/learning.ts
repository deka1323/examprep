/**
 * The learning rules, kept pure so they are easy to test and to reason about:
 * spaced repetition, topic mastery, points and streaks. Dates for streaks and daily goals are
 * Indian calendar days (IST), whatever the server's time zone.
 */

export type Level = "EASY" | "MEDIUM" | "HARD";

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The IST calendar date of an instant, as YYYY-MM-DD. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whole days from date a to date b (both YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

// ---- Spaced repetition ------------------------------------------------------------------------

export interface Srs {
  dueAt: Date | null;
  intervalDays: number;
  ease: number;
  repetitions: number;
}

/** After this interval a question has been learned: it leaves the revision queue. */
export const GRADUATE_AFTER_DAYS = 90;

/**
 * SM-2, adapted to multiple choice. Only questions the student got wrong or guessed enter
 * revision; a question answered correctly and confidently at first sight is known already and
 * would only crowd the queue. Once in revision, every answer reschedules it.
 */
export function nextSrs(
  current: Srs,
  answer: { correct: boolean; guessed: boolean; inRevision: boolean },
  now: Date,
): Srs {
  if (!answer.inRevision && answer.correct && !answer.guessed) return current;
  const quality = !answer.correct ? 1 : answer.guessed ? 3 : 5;
  let { ease, repetitions, intervalDays } = current;
  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    repetitions += 1;
    intervalDays =
      repetitions === 1 ? 1 : repetitions === 2 ? 3 : Math.round(intervalDays * ease * 10) / 10;
  }
  ease = Math.max(1.3, ease + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (intervalDays > GRADUATE_AFTER_DAYS) {
    return { dueAt: null, intervalDays, ease, repetitions };
  }
  return {
    dueAt: new Date(now.getTime() + intervalDays * DAY_MS),
    intervalDays,
    ease,
    repetitions,
  };
}

// ---- Topic mastery ----------------------------------------------------------------------------

const MASTERY_TARGET: Record<Level, number> = { EASY: 0.7, MEDIUM: 0.85, HARD: 1 };
const MASTERY_STEP = 0.15;
/** Mastery halves after this many days without practice (applied when read). */
export const MASTERY_HALF_LIFE_DAYS = 60;

/** Moves mastery toward what the answer shows: easy questions alone can't make a topic "mastered". */
export function nextMastery(current: number, answer: { correct: boolean; difficulty: Level }) {
  const target = answer.correct ? MASTERY_TARGET[answer.difficulty] : 0;
  return Math.round((current + (target - current) * MASTERY_STEP) * 1000) / 1000;
}

/** Mastery as shown, decayed for the time since the topic was last practised. */
export function currentMastery(stored: number, lastPracticedAt: Date | null, now: Date): number {
  if (!lastPracticedAt) return stored;
  const days = Math.max(0, (now.getTime() - lastPracticedAt.getTime()) / DAY_MS);
  return Math.round(stored * 0.5 ** (days / MASTERY_HALF_LIFE_DAYS) * 1000) / 1000;
}

/** How a topic is labelled in progress: by how much was done and how well. */
export function topicState(p: { answered: number; mastery: number }) {
  if (p.answered === 0) return "NOT_STARTED" as const;
  if (p.answered >= 10 && p.mastery < 0.4) return "WEAK" as const;
  if (p.mastery >= 0.75) return "STRONG" as const;
  return "PRACTISING" as const;
}

// ---- Points -----------------------------------------------------------------------------------

export const POINTS: Record<Level, number> = { EASY: 2, MEDIUM: 3, HARD: 5 };
/** Leaderboard points per IST day: practice beyond this still counts for learning, not rank. */
export const DAILY_POINTS_CAP = 500;

export function cappedPoints(earned: number, alreadyToday: number): number {
  return Math.max(0, Math.min(earned, DAILY_POINTS_CAP - alreadyToday));
}

// ---- Streaks ----------------------------------------------------------------------------------

export interface Streak {
  current: number;
  longest: number;
  freezes: number;
  lastActive: string | null;
}

/** A day counts once the student answers anything or logs any exercise. Freezes cover missed days, one each. */
export function nextStreak(streak: Streak, today: string): Streak {
  if (streak.lastActive === today) return streak;
  if (streak.lastActive && daysBetween(streak.lastActive, today) < 0) return streak; // clock skew
  let { current, freezes } = streak;
  const gap = streak.lastActive ? daysBetween(streak.lastActive, today) : Infinity;
  const missed = gap - 1;
  if (gap === 1) current += 1;
  else if (Number.isFinite(gap) && missed <= freezes) {
    freezes -= missed;
    current += 1;
  } else current = 1;
  return { current, longest: Math.max(streak.longest, current), freezes, lastActive: today };
}
