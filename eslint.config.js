// Lint config for every TypeScript package. Apps with their own framework rules (Next.js, Expo)
// extend this when they are added.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "**/generated/**",
    "**/.turbo/**",
    "pipeline/**",
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "no-console": "error",
    },
  },
  {
    files: ["**/scripts/**", "**/seed/**", "**/*.config.{js,ts}", "**/seed*.ts"],
    rules: { "no-console": "off" },
  },
]);
