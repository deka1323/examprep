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
  });
  // Practised now: an offline pack should not offer these again.
  markUsed(
    input.examPaperId ?? useSettings.getState().primaryPaperId,
    input.questions.map((q) => q.id),
  );
  router.push("/session");
}

export async function startDailyQuiz(paperId: string, title: string) {
  const quiz = await api<{ id: string; questions: Question[] }>(`/daily-quiz?paperId=${paperId}`);
  openSession({
    kind: "QUIZ",
    title,
    questions: quiz.questions,
    quizId: quiz.id,
    examPaperId: paperId,
  });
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
