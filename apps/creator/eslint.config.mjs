import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // The app lives in apps/creator, not at the repository root.
  { settings: { next: { rootDir: import.meta.dirname } } },
  globalIgnores([".next/**", "out/**", "next-env.d.ts"]),
]);
