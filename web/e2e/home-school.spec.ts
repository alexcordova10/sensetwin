import { signUp } from "./account";
import { test, expect } from "@playwright/test";
import path from "node:path";

const TJ = { id: "510126002034", name: "Thomas Jefferson High for Science and Technology", lat: 38.81843, lon: -77.16881 };
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");

// Use my location -> nearest schools; picking one highlights it with a popup; "Make this my school" sticks.
test("location finds nearby schools; selected school gets a popup; default school opens first", async ({ page, context }, info) => {
  // phone copy is flaky on CI after the reload (slow map); the desktop copy covers the same steps
  test.skip(info.project.name === "phone", "flaky on phone CI; desktop covers it");
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: TJ.lat + 0.001, longitude: TJ.lon + 0.001 });
  await page.goto("/");
  await expect(page.locator('[data-schools-rendered="true"]')).toBeAttached({ timeout: 20_000 });
  await expect(page.getByTestId("home-score-math")).toContainText("100 − (0.35 × outside noise + 0.45 × crowding + 0.20 × school size)");

  await page.getByRole("button", { name: "Use my location" }).click();
  const near = page.getByTestId("nearby");
  await expect(near).toBeVisible({ timeout: 20_000 });
  await expect(near.getByRole("button").first()).toContainText(TJ.name); // the closest one
  await near.getByRole("button").first().click();

  await expect(page.locator(".maplibregl-popup")).toContainText(TJ.name);
  await expect(page.locator(".maplibregl-popup")).toContainText(/\d+\/100 SenseTwin Score/);
  await page.getByRole("button", { name: "☆ Make this my school" }).click();
  await expect(page.getByRole("button", { name: "★ My school (opens first)" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: TJ.name })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".maplibregl-popup")).toContainText(TJ.name, { timeout: 20_000 });
});

// A building added from a school's page is linked to that school, and the school page links back to it.
test("a building uploaded from a school page is linked to that school", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(90_000);
  await signUp(page);
  await page.goto(`/school/${TJ.id}`);
  await page.getByRole("link", { name: "Add your building" }).click();
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("school-link")).toContainText(TJ.name);
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.getByText(/Saved to your account/)).toBeVisible({ timeout: 30_000 });

  await page.goto(`/school/${TJ.id}`);
  // the school already has your plan: no upload prompt, the main button opens it
  await expect(page.getByTestId("my-buildings-for-school")).toContainText("floor 1");
  await expect(page.getByRole("link", { name: "Add your building" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open your building" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 20_000 });
});

// The selected school gets a visible ring on the map (the highlight layers exist and match exactly that school).
test("picking a school from search draws a ring around it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-schools-rendered="true"]')).toBeAttached({ timeout: 20_000 });
  await page.getByPlaceholder("Name, city or district").fill("Thomas Jefferson High for Science");
  await page.locator("main li button").first().click();
  await expect(page.locator(".maplibregl-popup")).toContainText(TJ.name, { timeout: 20_000 });
  await expect(page.locator("[data-selected-drawn]")).not.toHaveAttribute("data-selected-drawn", "0", { timeout: 20_000 });
  await expect(page.locator("[data-selected-drawn]")).toHaveAttribute("data-selected-drawn", /^[1-9]/);
  await page.screenshot({ path: "test-results/home-ring.png" });
});
