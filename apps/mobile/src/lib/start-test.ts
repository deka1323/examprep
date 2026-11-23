import * as Crypto from "expo-crypto";
import { router } from "expo-router";

import { api, ApiError } from "./api.ts";
import { useMock } from "./mock.ts";
import { useSettings } from "./settings.ts";
import type { StartedTest } from "./types.ts";

export type StartProblem = "SIGN_IN" | "TAKEN" | "NOT_OPEN" | "LOCKED" | "OTHER";

/** Starts or resumes a test and opens the exam screen; returns a problem to show otherwise. */
export async function startTest(testId: string): Promise<StartProblem | null> {
  try {
    const started = await api<StartedTest>(`/tests/${testId}/start`, {
      method: "POST",
      body: {
        clientAttemptId: Crypto.randomUUID(),
        language: useSettings.getState().questionLanguage === "as" ? "AS" : "EN",
      },
    });
    useMock.getState().begin(started);
    router.push("/mock");
    return null;
  } catch (error) {
    if (!(error instanceof ApiError)) return "OTHER";
    if (error.code === "SIGN_IN_REQUIRED") return "SIGN_IN";
    if (error.code === "ALREADY_TAKEN" || error.code === "TIME_UP") return "TAKEN";
    if (error.code === "NOT_OPEN") return "NOT_OPEN";
    if (error.code === "LOCKED") return "LOCKED";
    return "OTHER";
  }
}
