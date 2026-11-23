import { create } from "zustand";

import type { Session } from "./session.ts";
import type { AttemptSummary } from "./types.ts";

/** The finished set and the server's summary (null while offline), for the result screen. */
export const useResult = create<{
  session: Session | null;
  summary: AttemptSummary | null;
  set: (session: Session, summary: AttemptSummary | null) => void;
}>((set) => ({
  session: null,
  summary: null,
  set: (session, summary) => set({ session, summary }),
}));
