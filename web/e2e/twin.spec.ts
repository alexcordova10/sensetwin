import { signUp } from "./account";
import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

// Step 6 in a real browser (synthetic plan): route with all controls, blocking, time of day, 3D, Watch it change.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");

async function openTwin(page: Page) {
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
}

test("route, block a hallway, change time of day, 3D, watch it change", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(120_000);
  await openTwin(page);
  await page.getByRole("radio", { name: "2D" }).click(); // the route budget is measured without 3D drawing
  await page.getByRole("radio", { name: "Plan a route" }).click();
  const names = await page.locator("#room-list option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  await page.getByLabel("From").fill(names[0]);
  await page.getByLabel("To", { exact: true }).fill(names[names.length - 1]);
  const result = page.getByTestId("route-result");
  await expect(result).toContainText("Calm route");
  await expect(result).toContainText("Shortest route");
  await expect(result).toContainText(/\d+\/100/);
  const routeMs = Number((await page.getByText(/route \d+ ms/).textContent())!.match(/route (\d+) ms/)![1]);
  console.log("route ms (incl. worker round trip):", routeMs);
  expect(routeMs).toBeLessThan(150);

  // Block the hallway in the middle of the building (image px ~600, 365 of 1560 x 1125)
  const canvas = page.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: (600 / 1560) * box.width, y: (365 / 1125) * box.height } });
  await expect(page.getByText("Blocked hallways", { exact: true })).toBeVisible();
  await expect(result.getByText(/only hallway connecting these rooms|Route changed|Same route/).first()).toBeVisible();

  await page.getByRole("radio", { name: "Class time" }).click();
  await expect(result).toContainText("Calm route");

  await page.getByRole("radio", { name: "3D" }).click();
  await expect(page.getByTestId("building-3d")).toHaveAttribute("data-rendered", "true", { timeout: 20_000 });
  await page.getByRole("radio", { name: "Passing period" }).click(); // reroute while 3D is drawing (logged, not budgeted)
  await expect(page.getByText(/route \d+ ms/)).toBeVisible();
  console.log("3D on:", await page.getByText(/route \d+ ms/).textContent());
  await page.getByRole("radio", { name: "2D" }).click();

  await page.getByRole("button", { name: "Watch it change" }).click();
  await expect(page.getByText(/Watch it change:|no trip changed much/)).toBeVisible({ timeout: 30_000 });
});

test("explore: room details show load, noise, echo with ranges and sources; panels recompute echo", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(120_000);
  await openTwin(page);
  await page.getByRole("radio", { name: "2D" }).click();
  const canvas = page.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: (160 / 1560) * box.width, y: (200 / 1125) * box.height } }); // classroom 101
  await expect(page.getByText("SenseTwin Score", { exact: true })).toBeVisible();
  await expect(page.getByText(/Echo \(RT60\)/)).toBeVisible();
  await expect(page.getByText("classroom target 0.6 s")).toBeVisible();
  const echoBefore = await page.getByText(/likely [\d.]+–[\d.]+ s/).first().textContent();
  await page.getByRole("button", { name: "Add acoustic wall panels" }).click();
  await expect(page.getByText(/likely [\d.]+–[\d.]+ s/).first()).not.toHaveText(echoBefore!);
});

// Paused 2026-12-17 (team asked) while the phone layout of the 3D controls settles; re-enable with test(
test.skip("opens in 3D with sound flow; Try it changes the building live", async ({ page }, info) => {
  test.setTimeout(120_000);
  await openTwin(page);
  const b3 = page.getByTestId("building-3d");
  await expect(b3).toHaveAttribute("data-rendered", "true", { timeout: 20_000 });
  await expect(page.getByRole("radio", { name: "3D" })).toHaveAttribute("aria-checked", "true");
  await expect(b3.getByLabel("Sound flow")).toBeChecked();
  const score = page.getByTestId("try-it-score");
  await expect(score).toContainText(/Building score now \d+\/100/);
  await page.getByRole("button", { name: "Busier hallways (1.5× people)" }).click();
  await expect(score).toContainText(/before your changes \d+\/100/);
  const [now, before] = (await score.textContent())!.match(/(\d+)\/100/g)!.map((x) => parseInt(x));
  expect(now).toBeLessThanOrEqual(before); // busier = more overwhelming = lower score (100 = calmest)
  await page.getByRole("button", { name: "Undo all changes" }).click();
  await expect(score).not.toContainText("before your changes");
  if (info.project.name !== "phone") await page.screenshot({ path: "test-results/twin-3d.png" });
});
