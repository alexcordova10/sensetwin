import { defineConfig } from "vitest/config";

// Unit tests for the server (api/) and shared logic. Browser end-to-end tests live in web/e2e (Playwright).
export default defineConfig({
  test: { include: ["tests/unit/**/*.test.ts"], environment: "node" },
});
