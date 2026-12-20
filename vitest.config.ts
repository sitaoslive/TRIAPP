import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/**/test/**/*.test.ts", "packages/**/test/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    // DR restore drill creates/restores a real git bundle; 5s default timed out
    // at baseline (9439ms). 30s is a bound, not a skip.
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["apps/api/src/**/*.ts", "packages/contracts/src/**/*.ts"],
      // D-003: thresholds are a floor to ratchet, measured in CI; not a claim
      // of the 95/90 target, which remains open until coverage proves it.
      thresholds: { lines: 80, functions: 80, branches: 60, statements: 80 } // measured 87.5/88.5/70.4 on 2026-12-20,
    },
  },
});
