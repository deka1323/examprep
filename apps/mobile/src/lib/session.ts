import * as Crypto from "expo-crypto";
import { create } from "zustand";

import { readJson, writeJson } from "./storage.ts";
import type { Mode, Question } from "./types.ts";

export type SessionKind = "PRACTICE" | "QUIZ" | "REVISION";

export interface Answer {
  selected: number | null;
  guessed: boolean;
  timeMs: number;
  changedCount: number;
  answeredAt: string;
}

export interface Session {
  clientAttemptId: string;
  kind: SessionKind;
  title: string;
  quizId: string | null;
  examPaperId: string | null;
  subjectId: string | null;
  topicId: string | null;
  mode: Mode;
  questions: Question[];
  index: number;
  answers: Record<string, Answer>;
  startedAt: string;
  /** Built from the questions saved on the phone because there was no connection. */
  offline?: boolean;
  /** Played from a challenge: the result screen links to its scoreboard. */
  challengeCode?: string;
  /** Part of the day's practice: counts towards the daily goal. */
  daily?: boolean;
}

const KEY = "session.current";

interface SessionStore {
  /** The set being worked through; kept on the phone so "Continue" survives a restart. */
  current: Session | null;
  start: (session: Omit<Session, "clientAttemptId" | "index" | "answers" | "startedAt">) => void;
  answer: (questionId: string, selected: number, timeMs: number) => void;
  toggleGuess: (questionId: string) => void;
  goTo: (index: number) => void;
  markBookmarked: (questionId: string, bookmarked: boolean) => void;
  clear: () => void;
}

function persist(current: Session | null) {
  writeJson(KEY, current);
  return { current };
}

export const useSession = create<SessionStore>((set, get) => ({
  current: readJson<Session>(KEY),
  start: (session) =>
    set(
      persist({
        ...session,
        clientAttemptId: Crypto.randomUUID(),
        index: 0,
        answers: {},
        startedAt: new Date().toISOString(),
      }),
    ),
  answer: (questionId, selected, timeMs) => {
    const current = get().current;
    if (!current) return;
    const previous = current.answers[questionId];
    // Practice shows the answer straight away, so the first choice is final.
    if (previous?.selected !== undefined && previous.selected !== null) return;
    set(
      persist({
        ...current,
        answers: {
          ...current.answers,
          [questionId]: {
            selected,
            guessed: previous?.guessed ?? false,
            timeMs,
            changedCount: 0,
            answeredAt: new Date().toISOString(),
          },
        },
      }),
    );
  },
  toggleGuess: (questionId) => {
    const current = get().current;
    if (!current) return;
    const previous = current.answers[questionId] ?? {
      selected: null,
      guessed: false,
      timeMs: 0,
      changedCount: 0,
      answeredAt: new Date().toISOString(),
    };
    set(
      persist({
        ...current,
        answers: { ...current.answers, [questionId]: { ...previous, guessed: !previous.guessed } },
      }),
    );
  },
  goTo: (index) => {
    const current = get().current;
    if (!current) return;
    set(persist({ ...current, index: Math.max(0, Math.min(index, current.questions.length - 1)) }));
  },
  markBookmarked: (questionId, bookmarked) => {
    const current = get().current;
    if (!current) return;
    set(
      persist({
        ...current,
        questions: current.questions.map((q) => (q.id === questionId ? { ...q, bookmarked } : q)),
      }),
    );
  },
  clear: () => set(persist(null)),
}));

/** The attempt as the API takes it: every question seen, answered or skipped. */
export function toAttempt(session: Session, language: "AS" | "EN") {
  const now = Date.now();
  // A challenge is compared question for question, so every question counts (unseen ones as
  // skipped); otherwise only the questions the student got to.
  const seen = session.challengeCode
    ? session.questions
    : session.questions.slice(
        0,
        Math.max(
          session.index + 1,
          ...session.questions.map((q, i) => (session.answers[q.id]?.selected != null ? i + 1 : 0)),
        ),
      );
  return {
    clientAttemptId: session.clientAttemptId,
    kind: session.kind,
    quizId: session.quizId,
    examPaperId: session.examPaperId,
    subjectId: session.subjectId,
    topicId: session.topicId,
    daily: session.daily === true,
    mode: session.mode,
    language,
    source: "ONLINE" as const,
    startedAt: session.startedAt,
    durationMs: Math.max(0, now - Date.parse(session.startedAt)),
    answers: seen.map((q, position) => {
      const a = session.answers[q.id];
      return {
        questionId: q.id,
        position,
        selectedOption: a?.selected ?? null,
        guessed: a?.guessed ?? false,
        timeMs: a?.timeMs ?? 0,
        changedCount: a?.changedCount ?? 0,
        answeredAt: a?.answeredAt ?? new Date(now).toISOString(),
      };
    }),
  };
}
