import { defineConfig } from "vitest/config";

// Local-only audits on OUR real floor plan in data/private/ (gitignored). Never runs in CI, never uploads anything.
export default defineConfig({
  test: { include: ["tests/private/**/*.test.ts"], environment: "node", testTimeout: 600_000, hookTimeout: 600_000 },
});
