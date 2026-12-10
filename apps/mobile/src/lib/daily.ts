import { useQuery } from "@tanstack/react-query";

import { api } from "./api.ts";
import type { Question } from "./types.ts";

export interface DailyStatus {
  answered: number;
  goal: number;
  done: boolean;
}

export interface DailyReviewItem {
  question: Question;
  selected: number | null;
  correct: boolean | null;
}

/** Today's daily practice: answered so far against the student's goal. */
export function useDaily() {
  return useQuery({ queryKey: ["daily"], queryFn: () => api<DailyStatus>("/daily") });
}

/** The questions answered in today's daily practice, with the student's answers. */
export function useDailyReview() {
  return useQuery({
    queryKey: ["daily-review"],
    queryFn: () => api<{ items: DailyReviewItem[] }>("/daily/review"),
  });
}
