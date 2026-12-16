import { test, expect } from "@playwright/test";

// The assistant's tools run in the browser. Here Claude's side is scripted (no API key in CI), so we can check
// that the browser runs the tools on real data and sends the results back in the right format.
test("assistant: $15k for TJHSST -> search, optimizer, answer", async ({ page }) => {
  const requests: { messages: { role: string; content: unknown }[] }[] = [];
  await page.route("**/api/claude", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body.payload);
    const n = requests.length;
    const reply =
      n === 1
        ? { content: [{ type: "tool_use", id: "t1", name: "search_schools", input: { query: "Thomas Jefferson High for Science", state: "VA" } }], stop_reason: "tool_use" }
        : n === 2
          ? { content: [{ type: "tool_use", id: "t2", name: "run_optimizer", input: { school_id: "510126002034", budget_usd: 15000 } }], stop_reason: "tool_use" }
          : { content: [{ type: "text", text: "Start with staggered passing periods (free)." }], stop_reason: "end_turn" };
    await route.fulfill({ json: { ...reply, ai: true } });
  });
  await page.goto("/assistant");
  await page.getByRole("button", { name: /We have \$15,000/ }).click();
  await expect(page.getByTestId("chat")).toContainText("Start with staggered passing periods", { timeout: 20_000 });
  await expect(page.getByTestId("chat")).toContainText("Ran the fix planner with a $15,000 budget");

  // request 2 carries the search result; request 3 carries the optimizer result with sourced numbers
  const tr = (i: number) => JSON.parse(((requests[i].messages.at(-1)!.content as { content: string }[])[0]).content);
  expect(tr(1).results[0].id).toBe("510126002034");
  const opt = tr(2);
  console.log("optimizer tool result", JSON.stringify(opt).slice(0, 300));
  expect(opt.fixes.map((f: { id: string }) => f.id)).toContain("staggered_passing");
  expect(opt.score_after).toBeLessThan(opt.score_before); // SenseTwin Score: lower = calmer (0 = calmest)
  expect(opt.source).toMatch(/simulated/);
  await expect(page.getByRole("link", { name: /Open Thomas Jefferson/ })).toBeVisible();
});

test("assistant: demo mode explains where to get the numbers", async ({ page }) => {
  await page.route("**/api/claude", (route) => route.fulfill({ json: { demo: true, reason: "no_key" } }));
  await page.goto("/assistant");
  await page.getByLabel("Your question").fill("hi");
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.getByText(/assistant is unavailable right now \(no key\)/)).toBeVisible();
});
