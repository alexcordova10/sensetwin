import { signUp } from "./account";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Several floors at once: pick two plans, "Read all floors", both are saved and you can switch floors.
const PLAN = readFileSync(path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png"));
test("read several floors at once and switch between them", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(180_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles([
    { name: "school floor2.png", mimeType: "image/png", buffer: PLAN },
    { name: "school floor1.png", mimeType: "image/png", buffer: PLAN },
  ]);
  const batch = page.getByTestId("batch");
  await expect(batch).toContainText("2 floor plans selected");
  await expect(batch).toContainText("school floor1.png → floor 1");
  await batch.getByLabel("Building name").fill("Two-floor test school");
  await batch.getByRole("button", { name: "Read all floors" }).click();
  await expect(page.getByText(/Read and saved 2 floors of Two-floor test school to your account/)).toBeVisible({ timeout: 120_000 });
  const tabs = page.getByRole("tablist", { name: "Floors" });
  // a building with 2+ floors opens on "All floors": both floors on screen
  await expect(tabs.getByRole("tab", { name: "All floors" })).toHaveAttribute("aria-selected", "true");
  // it opens on the stacked 3D model; the 2D view shows each floor side by side
  await expect(page.getByTestId("building-3d")).toBeVisible();
  await page.getByTestId("building-view").getByRole("radio", { name: "2D" }).click();
  await expect(page.getByTestId("floor-1")).toBeVisible();
  await expect(page.getByTestId("floor-2")).toBeVisible();
  await tabs.getByRole("tab", { name: "Floor 2" }).click();
  await expect(tabs.getByRole("tab", { name: "Floor 2" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("twin-view")).toBeVisible();
});
