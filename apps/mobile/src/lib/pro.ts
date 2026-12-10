import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";

import { api, type PaymentBody } from "./api.ts";
import type { PlanSummary } from "./types.ts";

/**
 * Basic and Pro in the app. The server decides what's allowed; when it says no (402), the
 * "This is in Pro" sheet explains why in one line and offers Pro, never in the middle of a quiz.
 */

export type ProFeature =
  "MOCK_TESTS" | "PROGRESS" | "STUDY_TOPIC" | "NOTES_SUBJECT" | "QUIZ_LIMIT" | "DAILY_LIMIT";

export const useProSheet = create<{
  body: PaymentBody | null;
  show: (body: PaymentBody) => void;
  hide: () => void;
}>((set) => ({
  body: null,
  show: (body) => set({ body }),
  hide: () => set({ body: null }),
}));

/** Opens the sheet for a feature the student tapped (no request needed). */
export function showPro(feature: ProFeature, detail: Record<string, unknown> = {}) {
  useProSheet.getState().show({ error: "PRO_REQUIRED", feature, ...detail });
}

/** The student's plan (refreshed with any purchase: billing invalidates every query). */
export function usePlan() {
  const plan = useQuery({
    queryKey: ["me-plan"],
    queryFn: () => api<PlanSummary>("/me/plan"),
    staleTime: 5 * 60_000,
  });
  const limits = plan.data?.limits;
  return {
    plan: plan.data,
    /** True until the plan is known, so nothing flashes a lock on Pro students. */
    isPro: !limits || (limits.mockTests && limits.progress),
    limits,
  };
}
