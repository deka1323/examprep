import { api, Offline } from "./api.ts";
import { readJson, writeJson } from "./storage.ts";
import type { AttemptSummary } from "./types.ts";

type Attempt = { clientAttemptId: string } & Record<string, unknown>;

const KEY = "outbox.attempts";

/**
 * Finished attempts waiting to reach the server. An attempt is saved here before it is sent,
 * and removed only when the server has it, so nothing is lost on a bad connection. Sending the
 * same attempt twice is harmless (the server keys it by clientAttemptId).
 */
export function pendingAttempts(): Attempt[] {
  return readJson<Attempt[]>(KEY) ?? [];
}

function save(list: Attempt[]) {
  writeJson(KEY, list.length ? list : null);
}

export async function submitAttempt(attempt: Attempt): Promise<AttemptSummary | null> {
  save([
    ...pendingAttempts().filter((a) => a.clientAttemptId !== attempt.clientAttemptId),
    attempt,
  ]);
  try {
    const summary = await api<AttemptSummary>("/attempts", { method: "POST", body: attempt });
    save(pendingAttempts().filter((a) => a.clientAttemptId !== attempt.clientAttemptId));
    return summary;
  } catch (error) {
    if (error instanceof Offline) return null; // kept; sent later
    throw error;
  }
}

let flushing = false;

/** Sends whatever is waiting (on start, when the app comes back, after a submit). */
export async function flushOutbox(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const attempt of pendingAttempts()) {
      try {
        await api("/attempts", { method: "POST", body: attempt });
        sent += 1;
      } catch (error) {
        if (error instanceof Offline) break;
        // Rejected for good (e.g. a question was removed): drop it rather than retry forever.
      }
      save(pendingAttempts().filter((a) => a.clientAttemptId !== attempt.clientAttemptId));
    }
  } finally {
    flushing = false;
  }
  return sent;
}
