import { defineConfig } from "vitest/config";

// Runs against real Postgres and Redis (pnpm services:up locally, service containers in CI).
// The global setup migrates the separate *_test database first.
export default defineConfig({
  test: {
    include: ["src/**/*.int.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
