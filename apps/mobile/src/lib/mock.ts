import { create } from "zustand";

import { api, Offline } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";
import type { StartedTest, TestResultView } from "./types.ts";

export interface MockAnswer {
  selected: number | null;
  /** "Mark for review", as in the real exam's interface. */
  marked: boolean;
  timeMs: number;
}

export interface MockState extends StartedTest {
  index: number;
  answers: Record<string, MockAnswer>;
  visited: string[];
  /** Server time minus phone time, so the countdown is right even if the phone clock isn't. */
  clockOffsetMs: number;
}

const KEY = "mock.current";

function persist(current: MockState | null) {
  writeJson(KEY, current);
  return { current };
}

/** Answers in the shape the API takes (checkpoint and submit). */
export function answersOf(state: MockState) {
  return Object.entries(state.answers).map(([questionId, a]) => ({
    questionId,
    selectedOption: a.selected,
    timeMs: a.timeMs,
  }));
}

/**
 * The mock test in progress. Kept on the phone (a crash or restart resumes it), and checkpointed
 * to the server, which also holds the deadline: time keeps running whatever happens to the app.
 */
export const useMock = create<{
  current: MockState | null;
  begin: (started: StartedTest) => void;
  select: (questionId: string, option: number, timeMs: number) => void;
  clearAnswer: (questionId: string) => void;
  toggleMark: (questionId: string) => void;
  goTo: (index: number) => void;
  end: () => void;
}>((set, get) => ({
  current: readJson<MockState>(KEY),
  begin: (started) => {
    const existing = get().current;
    if (existing?.attemptId === started.attemptId) return; // resuming: keep local answers
    const answers: Record<string, MockAnswer> = {};
    for (const s of started.saved)
      answers[s.questionId] = { selected: s.selectedOption, marked: false, timeMs: 0 };
    set(
      persist({
        ...started,
        index: 0,
        answers,
        visited: started.questions[0] ? [started.questions[0].id] : [],
        clockOffsetMs: Date.parse(started.serverTime) - Date.now(),
      }),
    );
  },
  select: (questionId, option, timeMs) => {
    const s = get().current;
    if (!s) return;
    const previous = s.answers[questionId];
    set(
      persist({
        ...s,
        answers: {
          ...s.answers,
          [questionId]: {
            selected: option,
            marked: previous?.marked ?? false,
            timeMs: (previous?.timeMs ?? 0) + timeMs,
          },
        },
      }),
    );
  },
  clearAnswer: (questionId) => {
    const s = get().current;
    if (!s) return;
    const previous = s.answers[questionId];
    set(
      persist({
        ...s,
        answers: {
          ...s.answers,
          [questionId]: {
            selected: null,
            marked: previous?.marked ?? false,
            timeMs: previous?.timeMs ?? 0,
          },
        },
      }),
    );
  },
  toggleMark: (questionId) => {
    const s = get().current;
    if (!s) return;
    const previous = s.answers[questionId] ?? { selected: null, marked: false, timeMs: 0 };
    set(
      persist({
        ...s,
        answers: { ...s.answers, [questionId]: { ...previous, marked: !previous.marked } },
      }),
    );
  },
  goTo: (index) => {
    const s = get().current;
    if (!s) return;
    const next = Math.max(0, Math.min(index, s.questions.length - 1));
    const id = s.questions[next]!.id;
    set(
      persist({
        ...s,
        index: next,
        visited: s.visited.includes(id) ? s.visited : [...s.visited, id],
      }),
    );
  },
  end: () => set(persist(null)),
}));

export async function checkpoint(state: MockState): Promise<void> {
  await api(`/test-attempts/${state.attemptId}/checkpoint`, {
    method: "PUT",
    body: { answers: answersOf(state) },
  }).catch(
    () => undefined, // the next checkpoint or the submit carries them
  );
}

/** Submits; offline, keeps trying until the grace period ends (then the checkpoint counts). */
export async function submitMock(state: MockState): Promise<TestResultView> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api<TestResultView>(`/test-attempts/${state.attemptId}/submit`, {
        method: "POST",
        body: { answers: answersOf(state) },
      });
    } catch (error) {
      if (!(error instanceof Offline) || attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)));
    }
  }
}
