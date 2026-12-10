import { router } from "expo-router";

import { api, PaymentRequired } from "./api.ts";
import { markUsed } from "./pack.ts";
import { useSettings } from "./settings.ts";
import { useSession, type SessionKind } from "./session.ts";
import type { Mode, Question } from "./types.ts";

/** Starts a set of questions and opens the question screen. */
export function openSession(input: {
  kind: SessionKind;
  title: string;
  questions: Question[];
  quizId?: string | null;
  examPaperId?: string | null;
  subjectId?: string | null;
  topicId?: string | null;
  mode?: Mode;
  offline?: boolean;
  challengeCode?: string;
  daily?: boolean;
}) {
  useSession.getState().start({
    kind: input.kind,
    title: input.title,
    quizId: input.quizId ?? null,
    examPaperId: input.examPaperId ?? null,
    subjectId: input.subjectId ?? null,
    topicId: input.topicId ?? null,
    mode: input.mode ?? "MIXED",
    questions: input.questions,
    offline: input.offline ?? false,
    challengeCode: input.challengeCode,
    daily: input.daily,
  });
  // Practised now: an offline pack should not offer these again.
  markUsed(
    input.examPaperId ?? useSettings.getState().primaryPaperId,
    input.questions.map((q) => q.id),
  );
  router.push("/session");
}

export async function startRevision(
  source: "due" | "mistakes" | "guesses" | "bookmarks",
  title: string,
) {
  let set: { questions: Question[] };
  try {
    set = await api<{ questions: Question[] }>("/revision", {
      method: "POST",
      body: { source, count: 10 },
    });
  } catch (error) {
    // Today's free questions are used up: the paywall has opened instead.
    if (error instanceof PaymentRequired) return true;
    throw error;
  }
  if (set.questions.length === 0) return false;
  openSession({ kind: "REVISION", title, questions: set.questions });
  return true;
}

/**
 * Today's practice: a mixed set from all the student's exams (or the given ones), picked like
 * the feed (new questions, revision due, weak topics). False when there is nothing to practise.
 */
export async function startDailyPractice(paperIds: string[] | null, title: string, count = 10) {
  let page: { items: Array<{ question: Question }> };
  try {
    page = await api<{ items: Array<{ question: Question }> }>("/feed", {
      method: "POST",
      body: { count, exclude: [], show: "MIXED", ...(paperIds?.length ? { paperIds } : {}) },
    });
  } catch (error) {
    if (error instanceof PaymentRequired) return true;
    throw error;
  }
  const questions = page.items.map((item) => item.question);
  if (questions.length === 0) return false;
  openSession({
    kind: "PRACTICE",
    title,
    questions,
    examPaperId: paperIds?.length === 1 ? paperIds[0] : null,
    daily: true,
  });
  return true;
}

/**
 * A Study set: a topic's free questions, or ten from a subject's topics, across the chosen
 * exams. Free practice: it does not use the day's question allowance. False when empty.
 */
export async function startStudy(input: {
  paperIds: string[];
  subjectId: string;
  topicId?: string;
  title: string;
  /** Basic: make this topic the subject's free one in place of the old (after the wait). */
  switchTopic?: boolean;
}) {
  const set = await api<{ questions: Question[] }>("/study/start", {
    method: "POST",
    body: input.topicId
      ? {
          paperIds: input.paperIds,
          topicId: input.topicId,
          ...(input.switchTopic ? { switchTopic: true } : {}),
        }
      : { paperIds: input.paperIds, subjectId: input.subjectId },
  });
  if (set.questions.length === 0) return false;
  openSession({
    kind: "PRACTICE",
    title: input.title,
    questions: set.questions,
    examPaperId: input.paperIds.length === 1 ? input.paperIds[0] : null,
    subjectId: input.subjectId,
    topicId: input.topicId ?? null,
  });
  return true;
}

/** One previous year's paper as a practice set. */
export async function startPyq(paperId: string, year: number, title: string) {
  let set: { questions: Question[] };
  try {
    set = await api<{ questions: Question[] }>(`/papers/${paperId}/pyq/${year}`);
  } catch (error) {
    if (error instanceof PaymentRequired) return true;
    throw error;
  }
  if (set.questions.length === 0) return false;
  openSession({ kind: "PRACTICE", title, questions: set.questions, examPaperId: paperId });
  return true;
}
