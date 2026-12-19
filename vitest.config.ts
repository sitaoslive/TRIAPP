import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["apps/**/test/**/*.test.ts", "packages/**/test/**/*.test.ts"],
    clearMocks: true,
    restoreMocks: true,
    coverage: { reporter: ["text", "json", "json-summary", "html"], reportOnFailure: true },
  },
});
