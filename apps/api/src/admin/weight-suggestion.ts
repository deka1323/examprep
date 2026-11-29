/**
 * Suggests a syllabus's weights from the official previous-year papers already imported.
 *
 * The rules, in the order they apply:
 *
 * 1. Every past question is placed under the syllabus topic that covers it (the deepest one, so
 *    "maths/percentage/successive" counts for "maths/percentage" when that includes sub-topics).
 *    Questions with no topic, or outside the syllabus, are reported, never counted.
 * 2. Each year gives each subject and topic a share. Recent years count more: the newest paper
 *    has weight 1, the one before 0.6, then 0.36 … (so three years blend about 50 / 30 / 20).
 * 3. One paper is a small sample (135 questions over ~40 topics is ~3 a topic), so the blend is
 *    pulled towards the current weights as if each topic had a few "imaginary" questions at its
 *    current share. More papers, less pull.
 * 4. No topic drops below a small floor: a topic missing from one paper can still come next time.
 * 5. Subject question counts are suggested only when the syllabus has none at all: official
 *    counts (ADRE Grade III) are never overwritten.
 * 6. A change counts as significant only above a threshold, so noise does not demand a version.
 *
 * Pure: no database, so every rule is unit-tested.
 */

export interface SyllabusTopicInput {
  topicId: string;
  path: string;
  name: string;
  weight: number;
  includeDescendants: boolean;
}

export interface SyllabusSubjectInput {
  subjectId: string;
  name: string;
  questionCount: number | null;
  weightagePct: number | null;
  topics: SyllabusTopicInput[];
}

/** One past question: its year, and its topic (null when the import left it unclassified). */
export interface PastQuestion {
  year: number;
  topic: { path: string; name: string; subjectId: string; subjectName: string } | null;
}

export interface SuggestionOptions {
  /** Suggest subject question counts. Ignored when any subject already has a count. */
  suggestCounts: boolean;
  /** Weight of each older year relative to the next newer one. */
  recencyDecay: number;
  /** "Imaginary" questions per topic (or subject) at its current share. */
  priorPerItem: number;
  /** Smallest share any topic keeps within its subject (0.02 = 2%). */
  topicFloor: number;
  /** A topic's share must move by this much (0.03 = 3 points) to count as significant. */
  shareThreshold: number;
  /** A subject's question count must move by this many questions to count as significant. */
  countThreshold: number;
}

export const DEFAULT_OPTIONS: SuggestionOptions = {
  suggestCounts: true,
  recencyDecay: 0.6,
  priorPerItem: 2,
  topicFloor: 0.02,
  shareThreshold: 0.03,
  countThreshold: 2,
};

export interface TopicSuggestion {
  topicId: string;
  name: string;
  path: string;
  byYear: Record<number, number>;
  total: number;
  /** Shares within the subject, 0–1. */
  currentShare: number;
  suggestedShare: number;
  currentWeight: number;
  /** Written as the topic's weight: its share of the subject in percent. */
  suggestedWeight: number;
  significant: boolean;
}

export interface SubjectSuggestion {
  subjectId: string;
  name: string;
  byYear: Record<number, number>;
  total: number;
  currentCount: number | null;
  suggestedCount: number | null;
  currentPct: number | null;
  suggestedPct: number;
  significant: boolean;
  /** False when no past question fell in this subject: its values are left as they are. */
  hasData: boolean;
  topics: TopicSuggestion[];
}

export interface OutsideItem {
  subjectName: string | null;
  topicName: string | null;
  path: string | null;
  count: number;
}

export type CountsMode = "official" | "suggested" | "kept";

export interface Suggestion {
  years: Array<{ year: number; questions: number; weightPct: number }>;
  counted: number;
  unclassified: number;
  outside: OutsideItem[];
  countsMode: CountsMode;
  subjects: SubjectSuggestion[];
  significantChanges: number;
}

/** The syllabus topic covering a path: the deepest match, honouring "with sub-topics". */
export function coveringTopic<T extends { path: string; includeDescendants: boolean }>(
  topics: T[],
  path: string,
): T | null {
  let best: T | null = null;
  for (const topic of topics) {
    const covers =
      path === topic.path || (topic.includeDescendants && path.startsWith(`${topic.path}/`));
    if (covers && (!best || topic.path.length > best.path.length)) best = topic;
  }
  return best;
}

/** Recency weights for years given newest first, summing to 1. */
export function yearWeights(years: number[], decay: number): Map<number, number> {
  const sorted = [...years].sort((a, b) => b - a);
  const raw = sorted.map((_, i) => decay ** i);
  const sum = raw.reduce((a, b) => a + b, 0);
  return new Map(sorted.map((year, i) => [year, raw[i]! / sum]));
}

/** Shares (summing to 1) from non-negative values; equal shares when all are zero. */
function normalise(values: number[]): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  return sum > 0 ? values.map((v) => v / sum) : values.map(() => 1 / values.length);
}

/**
 * Blends each year's shares (newer years weigh more), then pulls the result towards the prior
 * as if `prior` stood for `priorCount` questions next to the `observed` real ones.
 */
export function blendShares(
  countsByYear: Map<number, number[]>,
  weights: Map<number, number>,
  prior: number[],
  priorCount: number,
): number[] {
  const size = prior.length;
  const blended = new Array<number>(size).fill(0);
  let weightUsed = 0;
  let observed = 0;
  for (const [year, counts] of countsByYear) {
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    const w = weights.get(year) ?? 0;
    counts.forEach((count, i) => (blended[i]! += (w * count) / total));
    weightUsed += w;
    observed += total;
  }
  if (observed === 0) return [...prior];
  const fromData = blended.map((v) => v / weightUsed);
  return fromData.map(
    (share, i) => (observed * share + priorCount * prior[i]!) / (observed + priorCount),
  );
}

/** Raises every share to at least `floor`, taking the difference from the shares above it. */
export function applyFloor(shares: number[], floor: number): number[] {
  if (floor * shares.length >= 1) return shares.map(() => 1 / shares.length);
  let result = [...shares];
  for (let pass = 0; pass < shares.length; pass += 1) {
    const low = result.map((s) => s < floor);
    if (!low.some(Boolean)) break;
    const fixed = low.filter(Boolean).length * floor;
    const free = result.reduce((sum, s, i) => (low[i] ? sum : sum + s), 0);
    result = result.map((s, i) => (low[i] ? floor : (s / free) * (1 - fixed)));
  }
  return result;
}

/**
 * Whole numbers summing to `total`, in proportion to `shares` (largest remainder), each at
 * least `minimum`.
 */
export function apportion(shares: number[], total: number, minimum = 0): number[] {
  const base = shares.map(() => minimum);
  const left = total - minimum * shares.length;
  if (left <= 0) return base;
  const exact = shares.map((s) => s * left);
  const result = exact.map((v, i) => base[i]! + Math.floor(v));
  let remaining = total - result.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, rest: v - Math.floor(v) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (remaining <= 0) break;
    result[i]! += 1;
    remaining -= 1;
  }
  return result;
}

/** Percentages with one decimal that add up to exactly 100. */
function percentages(shares: number[]): number[] {
  return apportion(shares, 1000).map((tenths) => tenths / 10);
}

export function suggestWeights(
  subjects: SyllabusSubjectInput[],
  totalQuestions: number | null,
  questions: PastQuestion[],
  options: SuggestionOptions = DEFAULT_OPTIONS,
): Suggestion {
  const years = [...new Set(questions.map((q) => q.year))].sort((a, b) => b - a);
  const weights = yearWeights(years, options.recencyDecay);
  const subjectIndex = new Map(subjects.map((s, i) => [s.subjectId, i]));

  // Place every question: [subject][topic] counts per year, plus what could not be placed.
  const topicCounts = new Map<number, number[][]>();
  for (const year of years)
    topicCounts.set(
      year,
      subjects.map((s) => s.topics.map(() => 0)),
    );
  const outside = new Map<string, OutsideItem>();
  let unclassified = 0;
  let counted = 0;
  for (const question of questions) {
    if (!question.topic) {
      unclassified += 1;
      continue;
    }
    const si = subjectIndex.get(question.topic.subjectId);
    const subject = si === undefined ? null : subjects[si]!;
    const topic = subject ? coveringTopic(subject.topics, question.topic.path) : null;
    if (si === undefined || !subject || !topic) {
      const key = question.topic.path;
      const item = outside.get(key) ?? {
        subjectName: question.topic.subjectName,
        topicName: question.topic.name,
        path: question.topic.path,
        count: 0,
      };
      item.count += 1;
      outside.set(key, item);
      continue;
    }
    topicCounts.get(question.year)![si]![subject.topics.indexOf(topic)]! += 1;
    counted += 1;
  }

  // Subjects: the share of the paper each one takes.
  const subjectByYear = new Map(
    [...topicCounts].map(([year, perSubject]) => [
      year,
      perSubject.map((topics) => topics.reduce((a, b) => a + b, 0)),
    ]),
  );
  const currentPcts = subjects.map((s) => s.weightagePct);
  const subjectPrior = normalise(currentPcts.map((p) => p ?? 0));
  const subjectShares = blendShares(
    subjectByYear,
    weights,
    subjectPrior,
    options.priorPerItem * subjects.length,
  );
  const suggestedPcts = counted > 0 ? percentages(subjectShares) : currentPcts.map((p) => p ?? 0);

  const anyCount = subjects.some((s) => s.questionCount !== null);
  const countsMode: CountsMode = anyCount
    ? "official"
    : options.suggestCounts && totalQuestions !== null && counted > 0
      ? "suggested"
      : "kept";
  const suggestedCounts =
    countsMode === "suggested" ? apportion(subjectShares, totalQuestions!, 1) : null;

  let significantChanges = 0;
  const subjectResults = subjects.map((subject, si): SubjectSuggestion => {
    const byYear: Record<number, number> = {};
    for (const year of years) byYear[year] = subjectByYear.get(year)![si]!;
    const total = Object.values(byYear).reduce((a, b) => a + b, 0);
    const hasData = total > 0;

    const currentTopicShares = normalise(subject.topics.map((t) => t.weight));
    const topicShares = hasData
      ? applyFloor(
          blendShares(
            new Map(years.map((year) => [year, topicCounts.get(year)![si]!])),
            weights,
            currentTopicShares,
            options.priorPerItem * subject.topics.length,
          ),
          options.topicFloor,
        )
      : currentTopicShares;
    const topicWeights = hasData
      ? percentages(topicShares).map((w) => Math.max(w, 0.1))
      : subject.topics.map((t) => t.weight);

    const topics = subject.topics.map((topic, ti): TopicSuggestion => {
      const topicByYear: Record<number, number> = {};
      for (const year of years) topicByYear[year] = topicCounts.get(year)![si]![ti]!;
      const significant =
        hasData && Math.abs(topicShares[ti]! - currentTopicShares[ti]!) >= options.shareThreshold;
      if (significant) significantChanges += 1;
      return {
        topicId: topic.topicId,
        name: topic.name,
        path: topic.path,
        byYear: topicByYear,
        total: Object.values(topicByYear).reduce((a, b) => a + b, 0),
        currentShare: currentTopicShares[ti]!,
        suggestedShare: topicShares[ti]!,
        currentWeight: topic.weight,
        suggestedWeight: topicWeights[ti]!,
        significant,
      };
    });

    const suggestedCount = suggestedCounts ? suggestedCounts[si]! : subject.questionCount;
    const pctMoved =
      Math.abs(suggestedPcts[si]! - (subject.weightagePct ?? 0)) >= options.shareThreshold * 100;
    const countMoved =
      suggestedCounts !== null &&
      Math.abs((suggestedCount ?? 0) - (subject.questionCount ?? 0)) >= options.countThreshold;
    const significant = counted > 0 && (pctMoved || countMoved);
    if (significant) significantChanges += 1;
    return {
      subjectId: subject.subjectId,
      name: subject.name,
      byYear,
      total,
      currentCount: subject.questionCount,
      suggestedCount,
      currentPct: subject.weightagePct,
      suggestedPct: suggestedPcts[si]!,
      significant,
      hasData,
      topics,
    };
  });

  return {
    years: years.map((year) => ({
      year,
      questions: subjectByYear.get(year)!.reduce((a, b) => a + b, 0),
      weightPct: Math.round(weights.get(year)! * 1000) / 10,
    })),
    counted,
    unclassified,
    outside: [...outside.values()].sort((a, b) => b.count - a.count),
    countsMode,
    subjects: subjectResults,
    significantChanges,
  };
}
