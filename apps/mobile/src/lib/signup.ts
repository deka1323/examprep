import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { create } from "zustand";

import { api, onSignupRequired } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";

/** Where the app asked: also what the admin panel's numbers are grouped by. */
export type SignupMoment = "HOME_CARD" | "STREAK" | "TEST_RESULT" | "REQUIRED";

export interface SignupStatus {
  signedUp: boolean;
  activeDays: number;
  ask: boolean;
  required: boolean;
  snoozeDays: number;
  daysLeft: number | null;
}

/** Whether to ask this guest to sign up (the server decides from their days of practice). */
export function useSignupStatus() {
  return useQuery({
    queryKey: ["signup-status"],
    queryFn: () => api<SignupStatus>("/signup-status"),
    staleTime: 5 * 60_000,
  });
}

const KEY = "signup.nudge";
const DAY_MS = 86_400_000;

interface NudgeState {
  /** The last pop-up ask (sheets only: the Home card doesn't count). */
  lastSheetAt?: number;
  /** "Not now" was tapped: no asks until then. */
  snoozeUntil?: number;
  /** The day the Home card was last counted as shown. */
  cardShownDay?: string;
}

const read = () => readJson<NudgeState>(KEY) ?? {};
const write = (patch: NudgeState) => writeJson(KEY, { ...read(), ...patch });

/** Not asking: signed up, too early, or "Not now" still in force. */
function quiet(status: SignupStatus | undefined, now: number) {
  if (!status || status.signedUp || !status.ask) return true;
  return (read().snoozeUntil ?? 0) > now;
}

/** The Home card: whenever asking is allowed (it doesn't interrupt anything). */
export function cardAllowed(status: SignupStatus | undefined, now = Date.now()) {
  return !quiet(status, now);
}

/** A pop-up ask: also at most one a day. */
export function sheetAllowed(status: SignupStatus | undefined, now = Date.now()) {
  return !quiet(status, now) && now - (read().lastSheetAt ?? 0) >= 20 * 3_600_000;
}

/** Records what happened with an ask (for the admin panel's numbers). Never fails loudly. */
export function logPrompt(moment: SignupMoment, action: "SHOWN" | "DISMISSED" | "ACCEPTED") {
  api("/signup-prompts", { method: "POST", body: { moment, action } }).catch(() => undefined);
}

/** The Home card, counted once a day. */
export function cardSeen() {
  const today = new Date().toISOString().slice(0, 10);
  if (read().cardShownDay === today) return;
  write({ cardShownDay: today });
  logPrompt("HOME_CARD", "SHOWN");
}

/** "Not now": no asks for the server's snooze days. */
export function snooze(moment: SignupMoment, days: number) {
  write({ snoozeUntil: Date.now() + days * DAY_MS });
  logPrompt(moment, "DISMISSED");
}

/** The "Save your progress" sheet, mounted once in the root layout. */
export const useSignupSheet = create<{
  moment: SignupMoment | null;
  streak: number;
  show: (moment: SignupMoment, streak?: number) => void;
  hide: () => void;
}>((set) => ({
  moment: null,
  streak: 0,
  show: (moment, streak = 0) => {
    write({ lastSheetAt: Date.now() });
    logPrompt(moment, "SHOWN");
    set({ moment, streak });
  },
  hide: () => set({ moment: null }),
}));

/** Opens the sheet at a good moment, if asking is allowed now. */
export function askAt(status: SignupStatus | undefined, moment: SignupMoment, streak = 0) {
  if (sheetAllowed(status)) useSignupSheet.getState().show(moment, streak);
}

// A guest past the free days started something new: the "Sign up to keep practising" screen
// (once, even when several requests are refused together).
let openedAt = 0;
onSignupRequired(() => {
  if (Date.now() - openedAt < 3000) return;
  openedAt = Date.now();
  router.push("/signup-required");
});
