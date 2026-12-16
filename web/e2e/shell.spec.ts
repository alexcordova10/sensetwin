import { test, expect } from "@playwright/test";

// The layout shell: navigation, and empty states that say what to do next.
test("home shows the national map area, with no fixed banner on top", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Estimates, not measurements.", { exact: true })).toHaveCount(0); // the top banner is gone (footer keeps a short note)
  await expect(page.getByRole("heading", { level: 1 })).toContainText("How loud, echoey and crowded");
});

test("navigation reaches every main page", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  for (const [label, heading] of [["My building", "My building"], ["My day", "My day"], ["Profile", "Your sensory profile"]]) {
    await nav.getByRole("link", { name: label }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  }
});

test("admin is linked only from the footer", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toHaveCount(0);
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Admin" })).toBeVisible();
});
