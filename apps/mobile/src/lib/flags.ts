import { useQuery } from "@tanstack/react-query";

import { api } from "./api.ts";

/**
 * Feature flags, switched in the admin panel (Feature flags). A feature ships in a build
 * switched off and appears once its flag is on for this student and this build:
 *
 *   const mockTests = useFlag("mock_tests");
 *   {mockTests ? <MockTestsTile /> : null}
 *
 * Unknown flags, and every flag before the first answer, are off. The answer is kept on the
 * phone with the rest of the query cache, so a flag stays as it was while offline, and is asked
 * again every five minutes and when the app comes back to the foreground.
 */
export function useFlags(): Record<string, boolean> {
  const flags = useQuery({
    queryKey: ["flags"],
    queryFn: () => api<{ flags: Record<string, boolean> }>("/flags"),
    staleTime: 5 * 60_000,
  });
  return flags.data?.flags ?? {};
}

export function useFlag(key: string): boolean {
  return useFlags()[key] ?? false;
}
