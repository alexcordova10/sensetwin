import { test, expect } from "@playwright/test";

// Admin flow with throwaway test secrets and in-memory storage (see playwright.config.ts).
const FAKE_KEY = "sk-ant-api03-e2e" + "Q".repeat(40) + "LAST";

test.describe.configure({ mode: "serial" });

test("admin: sign in, save key (never returned), toggle a feature, sign out", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "admin is a desktop task; one run is enough");
  // Record every API response body so we can prove the key never comes back.
  const bodies: string[] = [];
  page.on("response", async (r) => {
    if (r.url().includes("/api/")) bodies.push(await r.text().catch(() => ""));
  });

  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Admin sign-in" })).toBeVisible();

  await page.getByLabel("Password").fill("wrong password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("isn't right");

  await page.getByLabel("Password").fill("e2e-test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible();
  await expect(page.locator("main")).toContainText("Demo mode");
  // the team admin is also an account: header shows it right away, and personal pages open without signing up
  await expect(page.getByRole("link", { name: "Team admin" })).toBeVisible();
  await page.getByRole("link", { name: "Team admin" }).click();
  await expect(page.getByRole("heading", { name: "TJHSST demo" })).toBeVisible();
  await page.goto("/my-day");
  await expect(page.getByText("Create a free account")).toHaveCount(0);
  await page.goto("/admin");

  await page.getByLabel("Paste key").fill(FAKE_KEY);
  await page.getByRole("button", { name: "Save key" }).click();
  await expect(page.getByText("sk-ant-…LAST")).toBeVisible();
  // The saved key is stored with post-quantum encryption, and the admin page says so.
  await expect(page.getByTestId("encryption")).toContainText("ML-KEM-768 + ChaCha20-Poly1305 (post-quantum)");
  await expect(page.getByTestId("encryption")).toContainText("Every stored record uses post-quantum encryption.");
  await expect(page.getByLabel("Replace key")).toHaveValue("");

  await page.reload();
  await expect(page.getByText("sk-ant-…LAST")).toBeVisible();
  // The full key, and even its first part, must not appear in any response or in the page.
  for (const b of bodies) expect(b).not.toContain(FAKE_KEY.slice(0, 24));
  expect(await page.content()).not.toContain(FAKE_KEY.slice(0, 24));

  // Turn the Explain feature off; public config must reflect it.
  const sw = page.getByRole("switch", { name: "Explain This School" });
  await expect(sw).toHaveAttribute("data-state", "checked");
  await sw.click();
  await expect(page.getByRole("status")).toContainText("turned off");
  const pub = await (await page.request.get("/api/public-config")).json();
  expect(pub.features.explain).toBe(false);
  const refused = await page.request.post("/api/claude", { data: { feature: "explain", payload: { variant: "student", school: { id: "1" } } } });
  expect(refused.status()).toBe(403);
  await sw.click();
  await expect(sw).toHaveAttribute("data-state", "checked");

  // Audit log shows the actions.
  await expect(page.getByText("api key saved")).toBeVisible();

  // Clean up: remove the fake key so no later test ever sends it to Anthropic.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove key" }).click();
  await expect(page.getByText("No key saved")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Admin sign-in" })).toBeVisible();
  expect((await page.request.get("/api/admin-settings")).status()).toBe(401);
});

test("demo mode works with no key", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "one run is enough");
  // Fresh server state can't be guaranteed across tests, so remove the key first.
  await page.goto("/admin");
  await page.getByLabel("Password").fill("e2e-test-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Claude API key" })).toBeVisible();
  page.on("dialog", (d) => d.accept());
  const remove = page.getByRole("button", { name: "Remove key" });
  if (await remove.isVisible()) await remove.click();
  await expect(page.getByText("No key saved")).toBeVisible();
  const r = await page.request.post("/api/claude", { data: { feature: "profile", payload: { text: "Echoey gyms are hard for me." } } });
  expect(await r.json()).toEqual({ demo: true, reason: "no_key" });
  await page.goto("/");
  await expect(page.getByText("demo mode", { exact: true })).toHaveCount(0); // no header badge (team decision 2026-12-16)
});
