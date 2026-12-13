import { signUp } from "./account";
import { test, expect } from "@playwright/test";
import path from "node:path";

// Step 5 acceptance in a real browser: import the SYNTHETIC plan -> provisional twin within the 8 s budget ->
// edit a label -> save on this device -> reload -> re-open. (Local API has no key, so AI labels are skipped.)
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");

test("import synthetic plan -> twin in budget -> edit -> save -> reopen", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow; phone layout is checked in the mobile pass");
  test.setTimeout(60_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  const t0 = Date.now();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  const ms = Date.now() - t0;
  console.log("provisional twin in browser:", ms, "ms");
  expect(ms).toBeLessThan(8000);
  await expect(page.getByText("Finding rooms")).toBeVisible();
  await page.getByRole("button", { name: "Edit plan" }).click();
  const stats = await page.getByText(/walkable spaces reachable by hallway/).textContent();
  const [, total, connected, walkable] = stats!.match(/(\d+) spaces, (\d+) of (\d+)/)!.map(Number);
  expect(total).toBeGreaterThan(15);
  expect(connected).toBeGreaterThan(10);
  expect(walkable).toBeGreaterThanOrEqual(connected);

  // Edit: click open gym floor (image px 1200, 480 of 1560 x 1125; avoid the orange test stickers) and retype it.
  const canvas = page.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: (1200 / 1560) * box.width, y: (480 / 1125) * box.height } });
  await page.getByRole("combobox", { name: "Room type" }).selectOption("gym");
  await expect(page.getByRole("combobox", { name: "Room type" })).toHaveValue("gym");

  await page.getByLabel("Building name").fill("Synthetic test school");
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.getByRole("status")).toContainText("Saved to your account", { timeout: 30_000 });

  await page.reload();
  await page.getByRole("button", { name: /Synthetic test school, floor 1/ }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Edit plan" }).click();
  await page.getByText("How this twin was built").click();
  const reopen = await page.getByRole("row", { name: /re-open/ }).textContent();
  console.log("re-open:", reopen);
  expect(Number(reopen!.match(/(\d+) ms/)![1])).toBeLessThan(1000);
});
