import { Redirect } from "expo-router";

import { useSettings } from "@/lib/settings.ts";

export default function Index() {
  const onboarded = useSettings((s) => s.onboarded);
  return <Redirect href={onboarded ? "/(tabs)" : "/onboarding"} />;
}
