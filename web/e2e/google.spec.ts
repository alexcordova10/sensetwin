import { expect, test } from "@playwright/test";

// "Continue with Google": Google's script and our server's answer are faked (the real token check is unit-tested).
test("Continue with Google: a new user confirms 13+, then lands signed in", async ({ page }) => {
  await page.route("https://accounts.google.com/gsi/client", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: `window.google = { accounts: { id: {
        initialize(o) { window.__gcb = o.callback; },
        renderButton(el) { const b = document.createElement("button"); b.textContent = "Continue with Google"; b.onclick = () => window.__gcb({ credential: "fake-google-id-token-for-tests" }); el.appendChild(b); },
      } } };`,
    }),
  );
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/account", async (r) => {
    const body = r.request().postDataJSON() as Record<string, unknown> | null;
    if (r.request().method() !== "POST" || body?.action !== "google") return r.fallback();
    sent.push(body);
    if (!body.age13) return r.fulfill({ json: { needAge: true, email: "kid@example.com" } });
    return r.fulfill({ json: { account: { id: "g-test", email: "kid@example.com", role: "user" }, created: true, data: null } });
  });
  await page.goto("/signin?next=/profile");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const age = page.getByTestId("google-age");
  await expect(age).toBeVisible();
  await expect(age.getByRole("button", { name: "Create account" })).toBeDisabled();
  await age.getByLabel("I'm 13 or older.").check();
  await age.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  expect(sent.map((b) => [b.credential, b.age13])).toEqual([["fake-google-id-token-for-tests", false], ["fake-google-id-token-for-tests", true]]);
});
