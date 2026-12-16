import { test, expect } from "@playwright/test";

// Step 3 acceptance: the national map loads and any Virginia school opens with a range and sources.
test("map loads, search finds TJHSST, profile shows score, range and sources", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  // School dots must actually render (this caught a broken map worker once).
  await expect(page.locator('[data-schools-rendered="true"]')).toBeAttached({ timeout: 20_000 });
  await page.getByRole("combobox", { name: "Find a school" }).fill("Thomas Jefferson Science");
  await page.getByRole("option").filter({ hasText: "Thomas Jefferson High for Science and Technology" }).click();
  await expect(page.getByText("/100 SenseTwin Score", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open school profile" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Thomas Jefferson High for Science and Technology");
  await expect(page.getByText("SenseTwin Score (building level)")).toBeVisible();
  await expect(page.getByText(/likely \d+–\d+ \/100/)).toBeVisible();
  await expect(page.getByText("public data").first()).toBeVisible();
  await expect(page.getByText("simulated").first()).toBeVisible();
  await expect(page.getByText("What drives it")).toBeVisible();
  // simplified formula with this school's own numbers, and score values under the color scale
  const math = page.getByTestId("score-math");
  await expect(math).toContainText("Score = 100 − (0.35 × outside noise + 0.45 × crowding + 0.20 × school size)");
  await expect(math).toContainText(/This school: 100 − \(0\.35 × \d+ \+ 0\.45 × \d+ \+ 0\.20 × \d+\) = 100 − \d+ ≈ \d+/);
});

test("schools outside Virginia have full profiles (every state is processed)", async ({ page }) => {
  // first California school in the search index; its profile comes from a compressed detail file
  const rows = await (await page.request.get("/data/search/CA.json")).json();
  await page.goto(`/school/${rows[0][0]}`);
  await expect(page.getByText("SenseTwin Score (building level)")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("What drives it")).toBeVisible();
  await expect(page.getByText(/processing pending/)).toHaveCount(0);
});

test("explain works in demo mode with a template summary, not labeled AI", async ({ page }) => {
  await page.goto("/school/510126002034");
  await page.getByRole("button", { name: "Explain in plain words" }).click();
  await expect(page.getByText(/written by a simple template/)).toBeVisible();
  await expect(page.getByText("AI-generated")).toHaveCount(0);
});
