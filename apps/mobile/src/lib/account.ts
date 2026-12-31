import type { QueryClient } from "@tanstack/react-query";
import { Directory, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { flushAdEvents } from "./ads.ts";
import { api, ApiError, auth, forgetSession, Offline } from "./api.ts";
import { flushFitness, queuedWorkouts } from "./fitness.ts";
import { useMock } from "./mock.ts";
import { flushOutbox, pendingAttempts } from "./outbox.ts";
import { useSession } from "./session.ts";
import { forgetStudentSettings, resetSettings } from "./settings.ts";
import { storage } from "./storage.ts";
import { useWorkout } from "./tracker.ts";

/**
 * Deletes the student's account on the server, then everything about it on this phone: the
 * session, cached screens, settings, unsent answers and saved notes. The app starts over as a
 * fresh install. Can't be undone.
 */
export async function deleteAccount(queryClient: QueryClient) {
  await api("/me", { method: "DELETE", body: { confirm: "DELETE" } });
  await clearPhone(queryClient);
  resetSettings();
}

/**
 * Logs out: sends what is still waiting, ends the session on the server, then removes the
 * student's data from this phone (it may be shared). The account keeps everything, and the app
 * goes on as a new guest. "OFFLINE" or "WORKOUT": nothing was done, so nothing is lost.
 */
export async function logOut(queryClient: QueryClient): Promise<"DONE" | "OFFLINE" | "WORKOUT"> {
  if (useWorkout.getState().current) return "WORKOUT";
  await flushOutbox();
  await flushFitness();
  if (pendingAttempts().length || queuedWorkouts()) return "OFFLINE";
  await flushAdEvents();
  try {
    await auth("/sign-out", {});
  } catch (error) {
    if (error instanceof Offline) return "OFFLINE";
    // Already ended on the server: only this phone is left to clear.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  await clearPhone(queryClient);
  forgetStudentSettings();
  return "DONE";
}

/** Everything about the student on this phone, except the settings. */
async function clearPhone(queryClient: QueryClient) {
  await forgetSession();
  useSession.getState().clear();
  useMock.setState(useMock.getInitialState());
  queryClient.clear();
  storage.clearAll();
  if (Platform.OS !== "web") {
    try {
      const notes = new Directory(Paths.document, "notes");
      if (notes.exists) notes.delete();
    } catch {
      // Saved notes are only copies of public files; nothing personal is lost if one stays.
    }
  }
}
