import { create } from "zustand";

import { submitAttempt } from "./outbox.ts";
import { readJson, writeJson } from "./storage.ts";
import type { FeedShow, Level, Question } from "./types.ts";

/** What the feed shows. Null paperIds = all the student's exams. */
export interface FeedFilters {
  paperIds: string[] | null;
  subjectId: string | null;
  topicIds: string[];
  levels: Level[];
  show: FeedShow;
}

export const defaultFilters: FeedFilters = {
  paperIds: null,
  subjectId: null,
  topicIds: [],
  levels: [],
  show: "MIXED",
};

const KEY = "feed.filters";

export function activeFilterCount(f: FeedFilters): number {
  return (
    (f.subjectId ? 1 : 0) +
    f.topicIds.length +
    (f.levels.length ? 1 : 0) +
    (f.show !== "MIXED" ? 1 : 0)
  );
}

/** The request body for a page of the feed. */
export function feedRequest(filters: FeedFilters, exclude: string[], count = 15) {
  return {
    count,
    exclude: exclude.slice(-500),
    show: filters.show,
    ...(filters.paperIds?.length ? { paperIds: filters.paperIds } : {}),
    ...(filters.topicIds.length
      ? { topicIds: filters.topicIds }
      : filters.subjectId
        ? { subjectId: filters.subjectId }
        : {}),
    ...(filters.levels.length ? { levels: filters.levels } : {}),
  };
}

interface Answered {
  selected: number;
  correct: boolean;
  points: number;
  at: number;
}

interface FeedStore {
  filters: FeedFilters;
  /** Answers given on the feed this session, by question id (cards show their result). */
  answers: Record<string, Answered>;
  /** When the student started scrolling without a break (for the "take 5" card). */
  sessionStartedAt: number;
  breakShown: boolean;
  setFilters: (patch: Partial<FeedFilters>) => void;
  resetFilters: () => void;
  answer: (input: {
    question: Question;
    selected: number;
    language: "AS" | "EN";
    startedAt: number;
    /** The exam it counts for on leaderboards (the main one when it is among them). */
    paperId: string | null;
  }) => Promise<void>;
  dismissBreak: () => void;
}

const POINTS = { EASY: 2, MEDIUM: 3, HARD: 5 } as const;

export const useFeed = create<FeedStore>((set, get) => ({
  filters: { ...defaultFilters, ...readJson<Partial<FeedFilters>>(KEY) },
  answers: {},
  sessionStartedAt: Date.now(),
  breakShown: false,
  setFilters: (patch) => {
    const filters = { ...get().filters, ...patch };
    writeJson(KEY, filters);
    set({ filters });
  },
  resetFilters: () => {
    writeJson(KEY, null);
    set({ filters: { ...defaultFilters, paperIds: get().filters.paperIds } });
  },
  /**
   * Records an answer on a card at once (the card shows the result locally) and sends it as a
   * one-question practice attempt through the offline outbox.
   */
  answer: async ({ question, selected, language, startedAt, paperId }) => {
    if (get().answers[question.id]) return;
    const correct = selected === question.correctOption;
    set({
      answers: {
        ...get().answers,
        [question.id]: {
          selected,
          correct,
          points: correct ? POINTS[question.difficulty] : 0,
          at: Date.now(),
        },
      },
    });
    const now = new Date();
    await submitAttempt({
      clientAttemptId: `feed-${question.id}-${now.getTime()}`,
      kind: "PRACTICE",
      examPaperId: paperId,
      topicId: question.topic?.id ?? null,
      language,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Math.max(0, now.getTime() - startedAt),
      answers: [
        {
          questionId: question.id,
          position: 0,
          selectedOption: selected,
          guessed: false,
          timeMs: Math.min(60 * 60 * 1000, Math.max(0, now.getTime() - startedAt)),
          answeredAt: now.toISOString(),
        },
      ],
    }).catch(() => undefined);
  },
  dismissBreak: () => set({ breakShown: true, sessionStartedAt: Date.now() }),
}));
