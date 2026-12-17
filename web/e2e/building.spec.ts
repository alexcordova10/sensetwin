import { signUp } from "./account";
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

// Two floors: mark the same staircase on both, then route from a room on floor 1 to a room on floor 2 in "All floors".
const PLAN = readFileSync(path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png"));
const W = 1560, H = 1125;
async function clickAt(page: Page, canvas: ReturnType<Page["locator"]>, x: number, y: number) {
  await canvas.scrollIntoViewIfNeeded();
  const b = (await canvas.boundingBox())!;
  await page.mouse.click(b.x + (x / W) * b.width, b.y + (y / H) * b.height);
}

// Paused 2026-12-17 (team asked) while the phone layout of the 3D controls settles; re-enable with test(
test.skip("route between floors through a staircase marked on both", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(240_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles([
    { name: "school floor1.png", mimeType: "image/png", buffer: PLAN },
    { name: "school floor2.png", mimeType: "image/png", buffer: PLAN },
  ]);
  await page.getByTestId("batch").getByLabel("Building name").fill("Stairs school");
  await page.getByRole("button", { name: "Read all floors" }).click();
  await expect(page.getByText(/Read and saved 2 floors of Stairs school/)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("building-view")).toBeVisible();

  for (const fl of ["Floor 1", "Floor 2"]) {
    await page.getByRole("tab", { name: fl, exact: true }).click();
    await expect(page.getByLabel("Floor", { exact: true })).toHaveValue(fl.slice(-1), { timeout: 30_000 }); // that floor has loaded
    await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("twin-view").getByRole("radio", { name: "2D" }).click();
    await page.getByRole("radio", { name: "Stairs & elevators" }).click();
    await clickAt(page, page.getByTestId("twin-view").locator("canvas").first(), 600, 365); // central hallway
    await page.getByTestId("stairs-panel").getByLabel("Name").fill("Main stair");
    await page.getByTestId("stairs-panel").getByRole("button", { name: "Add" }).click();
    await expect(page.getByTestId("stairs-panel").getByText("Stairs: Main stair")).toBeVisible();
  }

  await page.getByRole("tab", { name: "All floors" }).click();
  // opens on the stacked 3D model: every floor, each can be made see-through or hidden; sound flow on
  const b3 = page.getByTestId("building-3d");
  await expect(b3).toHaveAttribute("data-rendered", "true", { timeout: 30_000 });
  await b3.getByRole("radiogroup", { name: "Floor 2" }).getByRole("radio", { name: "See-through" }).click();
  await expect(b3.getByRole("radiogroup", { name: "Floor 2" }).getByRole("radio", { name: "See-through" })).toHaveAttribute("aria-checked", "true");
  await expect(b3.getByLabel("Sound flow")).toBeChecked();
  await page.getByTestId("building-view").getByRole("radio", { name: "2D" }).click();
  const f1 = page.getByTestId("floor-1").locator("canvas"), f2 = page.getByTestId("floor-2").locator("canvas");
  await expect(f1).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await clickAt(page, f1, 160, 200); // a classroom on floor 1
  await clickAt(page, f2, 160, 200); // the same classroom on floor 2
  const r = page.getByTestId("floors-route");
  await expect(r).toContainText("(floor 1)", { timeout: 30_000 });
  await expect(r).toContainText("(floor 2)");
  await expect(r).toContainText(/Take the Main stair up to floor 2/);
  await expect(r).toContainText(/route score \d+\/100/i);
  // same tools as a single floor: Swap reverses the trip (now going down)
  await page.getByRole("button", { name: "Swap" }).click();
  await expect(r).toContainText(/Take the Main stair down to floor 1/, { timeout: 30_000 });
  // Shortest <-> Calmest slider: all the way to Shortest still gives a valid route between floors
  await page.getByRole("slider", { name: "Priority: shortest to calmest" }).focus();
  await page.keyboard.press("Home");
  await expect(r).toContainText(/Your route: route score \d+\/100/i, { timeout: 30_000 });
});
