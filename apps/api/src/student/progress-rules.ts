/**
 * The rules of the progress analysis, kept pure so they are easy to test and to explain to a
 * student ("why is my readiness 62?"). Everything here works on plain numbers the queries in
 * progress.ts have already gathered.
 */

// ---- Topics -----------------------------------------------------------------------------------

/** A topic is completed once this many of its questions are attempted… */
export const COMPLETE_AFTER = 15;
/** …with at least this share answered right. */
export const COMPLETE_ACCURACY = 0.6;
/** Below this accuracy (with enough answers to tell) a topic is weak. */
export const WEAK_ACCURACY = 0.5;
export const WEAK_AFTER = 5;
/** A completed topic not practised for this long is fading. */
export const FADING_AFTER_DAYS = 21;
/** Slower than the exam allows by this factor (with enough answers to tell) is slow. */
export const SLOW_FACTOR = 1.25;

export type TopicStatus = "NOT_STARTED" | "PRACTISING" | "WEAK" | "COMPLETED";

/** Right answers out of those answered (skips don't count either way); null before any. */
export function accuracy(correct: number, wrong: number): number | null {
  return correct + wrong === 0 ? null : correct / (correct + wrong);
}

export function topicStatus(t: { attempted: number; correct: number; wrong: number }): TopicStatus {
  if (t.attempted === 0) return "NOT_STARTED";
  const acc = accuracy(t.correct, t.wrong) ?? 0;
  if (t.attempted >= COMPLETE_AFTER && acc >= COMPLETE_ACCURACY) return "COMPLETED";
  if (t.attempted >= WEAK_AFTER && acc < WEAK_ACCURACY) return "WEAK";
  return "PRACTISING";
}

/**
 * How far a topic is towards "completed", 0–1: questions attempted (up to 15) times how close
 * the accuracy is to 60%. Partial work counts, so the readiness score moves with every set.
 */
export function topicCredit(t: { attempted: number; correct: number; wrong: number }): number {
  if (t.attempted === 0) return 0;
  const volume = Math.min(t.attempted, COMPLETE_AFTER) / COMPLETE_AFTER;
  const acc = accuracy(t.correct, t.wrong) ?? 0;
  return volume * Math.min(1, acc / COMPLETE_ACCURACY);
}

/** Share of the syllabus, by topic weight, for which `include` holds. */
export function weightedShare<T extends { weight: number }>(
  topics: T[],
  value: (t: T) => number,
): number {
  const total = topics.reduce((n, t) => n + t.weight, 0);
  if (total === 0) return 0;
  return topics.reduce((n, t) => n + t.weight * value(t), 0) / total;
}

// ---- Trend ------------------------------------------------------------------------------------

export type Direction = "UP" | "DOWN" | "FLAT";

/**
 * Whether daily practice is rising: the average of the later half of the period against the
 * earlier half. Changes under 10% (or under one question a day) are "flat".
 */
export function trend(perDay: number[]): { earlier: number; later: number; direction: Direction } {
  const half = Math.floor(perDay.length / 2);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const earlier = avg(perDay.slice(0, half));
  const later = avg(perDay.slice(perDay.length - half));
  const diff = later - earlier;
  const direction: Direction =
    Math.abs(diff) < Math.max(1, earlier * 0.1) ? "FLAT" : diff > 0 ? "UP" : "DOWN";
  return { earlier: round1(earlier), later: round1(later), direction };
}

/** Change from the previous period, as a share (0.18 = 18% more); null when there was none. */
export function change(now: number, before: number): number | null {
  return before === 0 ? null : Math.round(((now - before) / before) * 100) / 100;
}

// ---- Readiness --------------------------------------------------------------------------------

/** No readiness score until this many questions of the exam are attempted: it would be a guess. */
export const READINESS_AFTER = 100;

export const READINESS_WEIGHTS = { coverage: 0.3, accuracy: 0.35, mocks: 0.2, consistency: 0.15 };
/** Practice days in the last 30 that count as fully consistent. */
export const CONSISTENT_DAYS = 24;

export type ReadinessLabel = "NOT_STARTED" | "BUILDING" | "GETTING_THERE" | "READY";

export interface ReadinessInput {
  attempted: number;
  /** Weighted topic credit, 0–1. */
  coverage: number;
  /** Recent accuracy in this exam, 0–1 (null before any answer). */
  accuracy: number | null;
  /** Average percentile of the latest mock tests, 0–100 (null without any). */
  mockPercentile: number | null;
  /** Days with practice in the last 30. */
  activeDays30: number;
}

export interface Readiness {
  score: number | null;
  label: ReadinessLabel;
  /** Questions still to attempt before a score is shown. */
  needed: number;
  /** Each part 0–100, so the app can explain the score; mocks null when none were taken. */
  parts: { coverage: number; accuracy: number; mocks: number | null; consistency: number };
}

/**
 * One score out of 100 for how ready the student is for an exam: syllabus covered (by weight),
 * recent accuracy, mock tests and consistency. Without mocks their weight is shared by the rest.
 */
export function readiness(input: ReadinessInput): Readiness {
  const parts = {
    coverage: Math.round(input.coverage * 100),
    accuracy: Math.round((input.accuracy ?? 0) * 100),
    mocks: input.mockPercentile === null ? null : Math.round(input.mockPercentile),
    consistency: Math.round(Math.min(1, input.activeDays30 / CONSISTENT_DAYS) * 100),
  };
  const needed = Math.max(0, READINESS_AFTER - input.attempted);
  if (input.attempted === 0) return { score: null, label: "NOT_STARTED", needed, parts };
  if (needed > 0) return { score: null, label: "BUILDING", needed, parts };
  const w = READINESS_WEIGHTS;
  const weights = { ...w, mocks: parts.mocks === null ? 0 : w.mocks };
  const total = weights.coverage + weights.accuracy + weights.mocks + weights.consistency;
  const score = Math.round(
    (parts.coverage * weights.coverage +
      parts.accuracy * weights.accuracy +
      (parts.mocks ?? 0) * weights.mocks +
      parts.consistency * weights.consistency) /
      total,
  );
  const label: ReadinessLabel = score >= 70 ? "READY" : score >= 40 ? "GETTING_THERE" : "BUILDING";
  return { score, label, needed: 0, parts };
}

// ---- Likely score -----------------------------------------------------------------------------

/** Chance of a right answer in a topic not practised yet (a guess among four options). */
const GUESS = 0.25;

export interface PaperPattern {
  totalQuestions: number;
  totalMarks: number;
  negativeMarkPerWrong: number;
}

/**
 * A likely score in the real exam if it were today: each subject's questions answered at the
 * student's accuracy there (a guess's 25% for topics not practised yet), minus negative marks,
 * with a range that narrows as more questions are answered.
 */
export function likelyScore(
  pattern: PaperPattern,
  subjects: Array<{
    questionCount: number | null;
    topics: Array<{ weight: number; attempted: number; correct: number; wrong: number }>;
  }>,
  answered: number,
): { low: number; high: number; max: number } | null {
  if (pattern.totalQuestions <= 0 || pattern.totalMarks <= 0 || answered < READINESS_AFTER)
    return null;
  const perQuestion = pattern.totalMarks / pattern.totalQuestions;
  const counted = subjects.reduce((n, s) => n + (s.questionCount ?? 0), 0);
  let expected = 0;
  for (const s of subjects) {
    // Subjects without a question count share what the pattern leaves, evenly.
    const share =
      s.questionCount ??
      Math.max(0, pattern.totalQuestions - counted) /
        Math.max(1, subjects.filter((x) => x.questionCount === null).length);
    const p = weightedShare(s.topics, (t) =>
      t.attempted >= WEAK_AFTER ? (accuracy(t.correct, t.wrong) ?? GUESS) : GUESS,
    );
    const pp = s.topics.length ? p : GUESS;
    expected += share * (pp * perQuestion - (1 - pp) * pattern.negativeMarkPerWrong);
  }
  const spread = pattern.totalMarks * Math.max(0.03, 0.15 * Math.sqrt(READINESS_AFTER / answered));
  const clamp = (n: number) => Math.max(0, Math.min(pattern.totalMarks, Math.round(n)));
  return {
    low: clamp(expected - spread / 2),
    high: clamp(expected + spread / 2),
    max: pattern.totalMarks,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
