import { test, expect } from "@playwright/test";
import path from "node:path";

// Sound meter with Chromium's fake microphone (a steady test tone): live number appears, stop gives an average,
// and the reading can be saved to a specific room + time of day in a building twin.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }, permissions: ["microphone"] });

test("sound meter: live dBA, stop, save to a room", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(120_000);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save on this device" }).click();
  await expect(page.getByText("Saved on this device.")).toBeVisible();

  await page.goto("/meter");
  await page.getByRole("button", { name: "Start the meter" }).click();
  const meter = page.getByTestId("meter");
  await expect(meter).toContainText(/Listening… [5-9] s/, { timeout: 15_000 });
  // Chrome's fake microphone beeps with silent gaps, so check the loudest moment so far, not "now"
  const max = Number(await meter.locator("dt", { hasText: "Max" }).locator("xpath=following-sibling::dd").textContent());
  console.log("fake mic max reading (dBA, default offset):", max);
  expect(max).toBeGreaterThan(30);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(meter).toContainText("average over the reading");

  const room = page.getByLabel("Room");
  await room.selectOption({ index: 1 });
  await page.getByLabel("Time of day").selectOption({ label: "Lunch" });
  await page.getByRole("button", { name: "Save reading" }).click();
  await expect(page.getByText(/Saved on this device\. The building map now uses \d+ dBA/)).toBeVisible();
  const stored = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open("keyval-store"); r.onsuccess = () => res(r.result); });
    const keys: string[] = await new Promise((res) => { const q = db.transaction("keyval").objectStore("keyval").getAllKeys(); q.onsuccess = () => res(q.result as string[]); });
    const k = keys.find((x) => String(x).startsWith("user:"))!;
    return new Promise((res) => { const q = db.transaction("keyval").objectStore("keyval").get(k); q.onsuccess = () => res(Object.keys(q.result.readings)); });
  });
  expect(stored).toHaveLength(1);
  expect((stored as string[])[0]).toMatch(/^\d+_2$/); // <room id>_<lunch>
});
