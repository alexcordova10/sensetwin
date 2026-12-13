import { expect, type Page } from "@playwright/test";

// Personal features need an account: create a fresh one for each test (local test server, in-memory database).
export async function signUp(page: Page) {
  const email = `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await page.goto("/signin?mode=signup&next=/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long test password");
  await page.getByLabel("I'm 13 or older.").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("link", { name: "Account" }).first()).toBeVisible({ timeout: 15_000 });
  return email;
}
