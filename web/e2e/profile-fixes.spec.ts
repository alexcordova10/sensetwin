import { signUp } from "./account";
import { test, expect } from "@playwright/test";
import path from "node:path";

// Step 8 (part): profile (AI off -> demo examples + sliders), personal score on a school page, Fix planner.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");

test("profile: demo example -> confirm -> school page shows 'For your profile'", async ({ page }) => {
  await signUp(page);
  await page.goto("/profile");
  await page.getByLabel("What is hard for you at school?").fill("Bells are the worst");
  await page.getByRole("button", { name: "Suggest my settings" }).click();
  await expect(page.getByText(/AI is unavailable right now/)).toBeVisible();
  await page.getByRole("button", { name: /Packed hallways/ }).click();
  await expect(page.getByTestId("profile-confirm")).toContainText("packed hallways are overwhelming");
  await page.getByRole("button", { name: "Yes, use this" }).click();
  await expect(page.getByText(/Crowding 90%/).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved to your account." })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Crowding 90%/).first()).toBeVisible(); // saved on this device
  await page.goto("/school/510126002034");
  await expect(page.getByText("For your profile")).toBeVisible({ timeout: 15_000 });
});

test("fix planner: free fixes first; budget plan lowers the building score", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(120_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.getByText(/Saved to your account/)).toBeVisible({ timeout: 30_000 });
  await page.goto("/optimizer");
  const list = page.getByTestId("fix-list");
  await expect(list).toBeVisible({ timeout: 30_000 });
  await expect(list.locator("li").first()).toContainText("free");
  const before = Number((await page.getByText(/Building score now/).textContent())!.match(/now ([\d.]+)/)![1]);
  await page.getByRole("button", { name: "Pick the best plan for this budget" }).click();
  await expect(page.getByText(/with your fixes/)).toBeVisible({ timeout: 30_000 });
  const after = Number((await page.getByText(/with your fixes/).textContent())!.match(/fixes ([\d.]+)/)![1]);
  console.log("building score", before, "->", after);
  expect(after).toBeLessThan(before); // SenseTwin Score: lower = calmer, so fixes lower it
  await expect(page.getByText(/Costs are typical price ranges/)).toBeVisible();

  // building level for a Virginia school
  await page.getByPlaceholder("School name or city").fill("Thomas Jefferson High for Science");
  await page.getByRole("button", { name: /Thomas Jefferson High/ }).first().click();
  await expect(page.getByText(/Building-level score/)).toBeVisible();
  await page.getByLabel("Staggered passing periods").check();
  await expect(page.getByText(/Building-level score [\d.]+\/100 → [\d.]+\/100/)).toBeVisible();
});
