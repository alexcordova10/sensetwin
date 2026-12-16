import { test, expect } from "@playwright/test";
import path from "node:path";

// Buildings and personal data live in the account: add them on one device, sign in on another, they're there.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");
test("building + spot saved on one device appear on another after signing in", async ({ browser }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(180_000);
  const email = `sync-${Date.now()}@example.com`, password = "a long sync test password";

  const a = await (await browser.newContext()).newPage();
  await a.goto("/signin?mode=signup&next=/twin");
  await a.getByLabel("Email").fill(email);
  await a.getByLabel("Password").fill(password);
  await a.getByLabel("I'm 13 or older.").check();
  await a.getByRole("button", { name: "Create account" }).click();
  await a.waitForURL("**/twin");
  await a.locator('input[type="file"]').setInputFiles(PLAN);
  await a.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(a.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await a.getByLabel("Building name").fill("Synced school");
  await a.getByRole("button", { name: "Save to my account" }).click();
  await expect(a.getByText(/Saved to your account/)).toBeVisible({ timeout: 30_000 });
  await a.getByRole("radio", { name: "2D" }).click();
  await a.getByRole("radio", { name: "My spots" }).click();
  const c = a.locator("canvas").first(), bb = (await c.boundingBox())!;
  await c.click({ position: { x: bb.width * 0.73, y: bb.height * 0.71 } });
  await a.getByLabel("Label").fill("Synced quiet bench");
  await a.getByRole("button", { name: "Add spot" }).click();
  await a.getByRole("link", { name: "Account" }).first().click();
  await a.getByRole("button", { name: "Save now" }).click();
  await expect(a.getByText(/Last saved/)).toBeVisible({ timeout: 15_000 });

  const b = await (await browser.newContext()).newPage(); // a different "device": empty browser storage
  await b.goto("/signin?next=/twin");
  await b.getByLabel("Email").fill(email);
  await b.getByLabel("Password").fill(password);
  await b.getByRole("button", { name: "Sign in", exact: true }).click();
  await b.waitForURL("**/twin");
  await expect(b.getByRole("button", { name: /Synced school, floor 1/ })).toBeVisible({ timeout: 30_000 });
  await b.getByRole("button", { name: /Synced school, floor 1/ }).click();
  await expect(b.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await b.getByRole("radio", { name: "My spots" }).click();
  await expect(b.getByText(/Synced quiet bench/).first()).toBeVisible();
});
