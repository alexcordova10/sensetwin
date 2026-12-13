import { signUp } from "./account";
import { test, expect } from "@playwright/test";
import path from "node:path";

// Sound meter with Chromium's fake microphone (a steady test tone): live number appears, stop gives an average,
// and the reading can be saved to a specific room + time of day in a building twin.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-audio-output"] }, permissions: ["microphone"] });

// Replace the microphone with a steady 1 kHz test tone at half of full scale (sine RMS = 0.354 -> -9 dBFS,
// A-weighting ~0 dB at 1 kHz), so the meter should read about -9 + 100 (default offset) = 91 dBA.
const toneMic = () => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    osc.frequency.value = 1000;
    const g = ctx.createGain();
    g.gain.value = 0.5;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(g).connect(dest);
    osc.start();
    return dest.stream;
  };
};

test("sound meter: live dBA, stop, save to a room", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(120_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save to my account" }).click();
  await expect(page.getByText(/Saved to your account/)).toBeVisible({ timeout: 30_000 });

  await page.addInitScript(toneMic);
  await page.goto("/meter");
  await page.getByRole("button", { name: "Start the meter" }).click();
  const meter = page.getByTestId("meter");
  await expect(meter).toContainText(/Listening… [5-9] s/, { timeout: 15_000 });
  // Chrome's fake microphone beeps with silent gaps, so check the loudest moment so far, not "now"
  const maxCell = meter.locator("dt", { hasText: "Max" }).locator("xpath=following-sibling::dd");
  await expect.poll(async () => Number(await maxCell.textContent()) || 0, { timeout: 20_000 }).toBeGreaterThan(85);
  const avg = Number(await meter.locator("dt", { hasText: "Average" }).locator("xpath=following-sibling::dd").textContent());
  console.log("1 kHz test tone at -9 dBFS reads (dBA, default offset):", avg);
  expect(Math.abs(avg - 91)).toBeLessThanOrEqual(1.5);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(meter).toContainText("average over the reading");

  const place = page.getByTestId("save-reading");
  // 1) a room from the list, at lunch
  await place.getByLabel("Or choose a room").selectOption({ index: 1 });
  await place.getByLabel("Time of day").selectOption({ label: "Lunch" });
  await place.getByRole("button", { name: "Save reading" }).click();
  await expect(page.getByText(/Saved to your account\. The map now uses \d+ dBA for .+ at lunch/)).toBeVisible();
  // 2) a spot in a hallway, tapped on the plan (image px ~600, 365 of 1560 x 1125 is the central hallway)
  const plan = place.getByTestId("reading-plan");
  const b = (await plan.boundingBox())!;
  await plan.click({ position: { x: (600 / 1560) * b.width, y: (365 / 1125) * b.height } });
  await expect(place.getByText(/Selected: a spot in /)).toBeVisible();
  await place.getByRole("button", { name: "Save reading" }).click();
  await expect(page.getByText(/within about 10 m/)).toBeVisible();
  const stored = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open("keyval-store"); r.onsuccess = () => res(r.result); });
    const keys: string[] = await new Promise((res) => { const q = db.transaction("keyval").objectStore("keyval").getAllKeys(); q.onsuccess = () => res(q.result as string[]); });
    const k = keys.find((x) => String(x).startsWith("user:"))!;
    return new Promise<{ readings: string[]; cells: number }>((res) => { const q = db.transaction("keyval").objectStore("keyval").get(k); q.onsuccess = () => res({ readings: Object.keys(q.result.readings), cells: q.result.cellReadings.length }); });
  });
  expect(stored.readings).toHaveLength(1);
  expect(stored.readings[0]).toMatch(/^\d+_2$/); // <room id>_<lunch>
  expect(stored.cells).toBe(1); // the hallway spot
});

test("sound meter needs an account", async ({ page }) => {
  await page.goto("/meter");
  await expect(page.getByRole("link", { name: "Create a free account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start the meter" })).toHaveCount(0);
});
