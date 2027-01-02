import { io, type Socket } from "socket.io-client";

import { ensureSession } from "./api.ts";
import { REALTIME_URL } from "./config.ts";
import type { Question } from "./types.ts";

export type LivePhase = "lobby" | "countdown" | "question" | "reveal" | "finished" | "cancelled";

export interface LiveSnapshot {
  sessionId: string;
  phase: LivePhase;
  isHost: boolean;
  index: number;
  total: number;
  perQuestionSec: number;
  /** Which exam, and the subject or topic the host chose (null: the whole exam). */
  about: {
    exam: { nameEn: string; nameAs: string | null } | null;
    focus: { nameEn: string; nameAs: string | null } | null;
  } | null;
  endsAt: number;
  serverTime: number;
  question: (Omit<Question, "correctOption"> & { correctOption: number | null }) | null;
  answered: boolean;
  players: Array<{ userId: string; name: string }>;
  me: { rank: number; score: number } | null;
  leaders: Array<{ name: string; score: number }>;
}

type Ack<T> = { ok: true; data: T } | { ok: false; error: string; message?: string };

let socket: Socket | null = null;

/** One connection for the app, signed in with the session token; reconnects by itself. */
export async function liveSocket(): Promise<Socket> {
  if (socket) return socket;
  const token = await ensureSession();
  socket = io(REALTIME_URL, {
    path: "/socket.io/",
    transports: ["websocket"],
    auth: { token },
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });
  return socket;
}

export function closeLiveSocket() {
  socket?.disconnect();
  socket = null;
}

export async function send<T>(event: string, body: unknown): Promise<Ack<T>> {
  const s = await liveSocket();
  return new Promise((resolve) => {
    s.timeout(8000).emit(event, body, (error: Error | null, response: Ack<T>) =>
      resolve(error ? { ok: false, error: "TIMEOUT" } : response),
    );
  });
}
