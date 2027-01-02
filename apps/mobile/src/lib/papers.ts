import { queryOptions } from "@tanstack/react-query";

import { api } from "./api.ts";
import type { TestListItem } from "./types.ts";

export interface PyqYear {
  year: number;
  questions: number;
  answered: number;
}

/** An exam's previous years' papers (shared by the exam list and the exam's own page). */
export const pyqQuery = (paperId: string) =>
  queryOptions({
    queryKey: ["pyq", paperId],
    queryFn: () => api<PyqYear[]>(`/papers/${paperId}/pyq`),
  });

/** An exam's mock tests. They open and close by the clock, so the list stays fresh. */
export const testsQuery = (paperId: string) =>
  queryOptions({
    queryKey: ["tests", paperId],
    queryFn: () => api<TestListItem[]>(`/papers/${paperId}/tests`),
    refetchInterval: 60_000,
    staleTime: 0,
  });

/** All years together: questions, and the share of them practised (0–1). */
export function pyqTotals(years: PyqYear[]) {
  const questions = years.reduce((n, y) => n + y.questions, 0);
  const answered = years.reduce((n, y) => n + Math.min(y.answered, y.questions), 0);
  return { questions, share: questions ? answered / questions : 0 };
}

export const testFinished = (test: TestListItem) =>
  Boolean(test.myAttempt && test.myAttempt.status !== "IN_PROGRESS");

/** A score as a percentage of the marks, 0–100. */
export const testPercent = (test: TestListItem) =>
  Math.max(0, Math.min(100, ((test.myAttempt?.score ?? 0) / Math.max(1, test.totalMarks)) * 100));

/** Tests by what the student can do with them: open now, coming up, completed, the rest. */
export function sortTests(tests: TestListItem[]) {
  const live = tests.filter((x) => x.phase === "live" && !testFinished(x));
  const upcoming = tests
    .filter((x) => x.phase === "upcoming")
    .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt));
  const done = tests.filter(testFinished);
  const rest = tests.filter((x) => !live.includes(x) && !upcoming.includes(x) && !done.includes(x));
  return { live, upcoming, done, rest, best: Math.max(0, ...done.map(testPercent)) };
}
