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
      // Ratcheted 2026-12-22 (Layer 5 quality gates) to just below measured
      // on main a25d7bf. Lockfile toolchain (vitest 3.2.7, CI parity):
      // lines 88.88, functions 89.29, branches 74.77, statements 88.88.
      // Preinstalled vitest 5.1.2 tree measured lower (86.51/85.99/73.69/
      // 83.89); floors sit below both so the Layer 1 vitest 5 merge does
      // not flake the gate.
      thresholds: { lines: 85, functions: 84, branches: 72, statements: 82 },
    },
  },
});
