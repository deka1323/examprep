import { createHash } from "node:crypto";

/**
 * Which over-the-air update a phone gets. Pure, so the rules are easy to test.
 *
 * Only the newest update of a runtime is ever changed (its share raised, or taken back); older
 * ones stay as they were when the next one was published. So walking from the newest down, the
 * first update that applies to the phone is the answer:
 *  - taken back: everyone gets its signed way back, also phones that never had it (it may be
 *    downloaded but not started yet);
 *  - rolling out: phones inside the share. The others go on to the one before it.
 */
export interface UpdateRow {
  id: string;
  status: "ACTIVE" | "ROLLED_BACK" | "EMBEDDED";
  rolloutPct: number;
  manifest: string;
  signature: string;
  undoId: string | null;
  undoManifest: string | null;
  undoSignature: string | null;
  embeddedDirective: string;
  embeddedSignature: string;
}

export type Offer =
  | { kind: "manifest"; id: string; body: string; signature: string }
  | { kind: "directive"; body: string; signature: string };

/** A phone's place in an update's rollout, 0–99: stable, and different for every update. */
export function rolloutBucket(updateId: string, clientId: string): number {
  return createHash("sha256").update(`${updateId}:${clientId}`).digest().readUInt32BE(0) % 100;
}

function wayBack(u: UpdateRow): Offer {
  if (u.status === "ROLLED_BACK" && u.undoId && u.undoManifest && u.undoSignature)
    return { kind: "manifest", id: u.undoId, body: u.undoManifest, signature: u.undoSignature };
  return { kind: "directive", body: u.embeddedDirective, signature: u.embeddedSignature };
}

/** `updates`: one runtime's, newest first. `failed`: updates that crashed on this phone. */
export function offerFor(
  updates: UpdateRow[],
  phone: { clientId: string | null; failed: string[] },
): Offer | null {
  for (const u of updates) {
    if (u.status !== "ACTIVE") return wayBack(u);
    const inside =
      u.rolloutPct >= 100 ||
      (phone.clientId !== null && rolloutBucket(u.id, phone.clientId) < u.rolloutPct);
    if (inside && !phone.failed.includes(u.id))
      return { kind: "manifest", id: u.id, body: u.manifest, signature: u.signature };
  }
  return null;
}

/** What everyone has now, for the next update's way back (null: the code inside the app). */
export function liveForEveryone(updates: UpdateRow[]): string | null {
  for (const u of updates) {
    if (u.status !== "ACTIVE") {
      const back = wayBack(u);
      return back.kind === "manifest" ? back.body : null;
    }
    if (u.rolloutPct >= 100) return u.manifest;
  }
  return null;
}
