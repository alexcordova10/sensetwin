import { defineConfig, devices } from "@playwright/test";

/*
  End-to-end tests. They run against the Vite dev server with the local API enabled (LOCAL_API=1), using
  throwaway test secrets and in-memory storage, never the real Vercel secrets or database.
  ADMIN_PASSWORD_HASH below is the bcrypt hash of the test-only password "e2e-test-password".
*/
export default defineConfig({
  testDir: "./e2e",
  // One test at a time in CI: the speed checks (provisional twin <= 8 s, route <= 150 ms) must measure the app,
  // not tests competing for the same CPU.
  workers: process.env.CI ? 1 : undefined,
  use: { baseURL: "http://localhost:4173" },
  webServer: {
    command: "npm run build && npx vite preview --port 4173 --strictPort",
    port: 4173,
    reuseExistingServer: !process.env.CI,
    env: {
      LOCAL_API: "1",
      VITE_GOOGLE_CLIENT_ID: "e2e-test-client.apps.googleusercontent.com", // shows the Google button; Google itself is faked in google.spec
      SIGNUP_DAILY_LIMIT: "1000", // every browser test signs up from the same address
      SESSION_SECRET: "e2e-only-session-secret-0123456789abcdef0123456789",
      SETTINGS_ENCRYPTION_KEY: "ZTJlLW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM=",
      ADMIN_PASSWORD_HASH: "$2b$04$rPZ2p0.nOcXMhcK712drqO3XpGyTt9zR2/zM4cQI8nZUmIGmC2rbG",
    },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
