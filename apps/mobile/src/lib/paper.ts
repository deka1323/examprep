import { useQuery } from "@tanstack/react-query";

import { api } from "./api.ts";
import { useSettings } from "./settings.ts";
import type { Me } from "./types.ts";

/** The student's main exam paper: from settings, or from their account (another phone). */
export function usePrimaryPaper(): string | null {
  const local = useSettings((s) => s.primaryPaperId);
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me"), enabled: !local });
  return local ?? me.data?.targets.find((t) => t.isPrimary)?.examPaperId ?? null;
}
