import { signUp } from "./account";
import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

// Step 7 acceptance in a browser: clap test 1.2 +/- 0.1 s, spots, data survives reload, My day, delete clears it.
const PLAN = path.resolve(import.meta.dirname, "../../tests/fixtures/floorplan/test_plan_used.png");

// A 4-second synthetic clap (energy falls 60 dB in 1.2 s) as a 16-bit mono WAV file.
function clapWav(rt60 = 1.2, sr = 48000, seconds = 4): Buffer {
  let seed = 7;
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const n = sr * seconds, onset = sr / 2;
  const pcm = Buffer.alloc(44 + n * 2);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write("WAVE", 8); pcm.write("fmt ", 12);
  pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(sr, 24);
  pcm.writeUInt32LE(sr * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    let v = r() * 0.0005;
    if (i >= onset) v += r() * Math.pow(10, (-60 * ((i - onset) / sr)) / rt60 / 20) * 0.8;
    pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + 2 * i);
  }
  return pcm;
}

async function clickPlan(page: Page, x: number, y: number) {
  const two = page.getByTestId("twin-view").getByRole("radio", { name: "2D" });
  if ((await two.getAttribute("aria-checked")) !== "true") await two.click(); // the plan opens in 3D
  const c = page.locator("canvas").first();
  const b = (await c.boundingBox())!;
  await c.click({ position: { x: (x / 1560) * b.width, y: (y / 1125) * b.height } });
}

test("clap test, spots, save + reload, My day, delete all", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "desktop flow");
  test.setTimeout(180_000);
  await signUp(page);
  await page.goto("/twin");
  await page.locator('input[type="file"]').setInputFiles(PLAN);
  await page.getByRole("button", { name: "Read my floor plan" }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Building name").fill("Day test school");
  await page.getByRole("button", { name: "Save to my account" }).click();

  // Clap test in classroom 101
  await clickPlan(page, 160, 200);
  const sr = page.getByTestId("sound-reading");
  await sr.getByText(/Clap test/).click();
  await sr.locator('input[type="file"]').setInputFiles({ name: "clap.wav", mimeType: "audio/wav", buffer: clapWav(1.2) });
  const echo = await sr.getByText(/Echo time [\d.]+ s/).textContent({ timeout: 20_000 });
  const rt = Number(echo!.match(/([\d.]+) s/)![1]);
  console.log("clap test in browser:", rt, "s");
  expect(Math.abs(rt - 1.2)).toBeLessThanOrEqual(0.1);
  await sr.getByRole("button", { name: "Use this reading" }).click();
  await expect(page.getByText(/Reading saved on this device/)).toBeVisible();

  // A quiet spot
  await page.getByRole("radio", { name: "My spots" }).click();
  await clickPlan(page, 1135, 800);
  await page.getByLabel("Label").fill("Bench by the east stairs");
  await page.getByRole("button", { name: "Add spot" }).click();
  await expect(page.getByText(/Bench by the east stairs/).first()).toBeVisible();
  // wait until the spot is written to this browser's storage (writes queue behind the building upload)
  await expect.poll(() => page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open("keyval-store"); r.onsuccess = () => res(r.result); });
    const keys: string[] = await new Promise((res) => { const q = db.transaction("keyval").objectStore("keyval").getAllKeys(); q.onsuccess = () => res(q.result as string[]); });
    const k = keys.find((x) => String(x).startsWith("user:"));
    if (!k) return 0;
    return new Promise<number>((res) => { const q = db.transaction("keyval").objectStore("keyval").get(k); q.onsuccess = () => res(q.result?.spots?.length ?? 0); });
  }), { timeout: 15_000 }).toBe(1);

  // Survives a reload
  await page.reload();
  await page.getByRole("button", { name: /Day test school, floor 1/ }).click();
  await expect(page.getByTestId("twin-view")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("radio", { name: "My spots" }).click();
  await expect(page.getByText(/Bench by the east stairs/).first()).toBeVisible();
  await page.getByRole("radio", { name: "Explore" }).click();
  await clickPlan(page, 160, 200);
  await expect(page.getByTestId("sound-reading").getByText(/Your saved reading/)).toBeVisible();

  // My day on TJ's Blue Day schedule
  await page.goto("/my-day");
  await page.getByRole("tab", { name: "Blue Day" }).click();
  await expect(page.locator("#myday-rooms option").first()).toBeAttached({ timeout: 20_000 }); // building loaded
  const names = await page.locator("#myday-rooms option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  await page.getByLabel("Room for Period 1").fill(names[0]);
  await page.getByLabel("Room for Period 2").fill(names[names.length - 1]);
  await page.getByRole("button", { name: "Plan my day" }).click();
  await expect(page.getByTestId("day-legs")).toContainText(/Route score \d+\/100/, { timeout: 30_000 });

  // Delete all my data
  await page.goto("/privacy");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete all my data" }).click();
  await expect(page.getByText(/Nothing from SenseTwin is left/)).toBeVisible();
  await expect(page.getByText(/Buildings \(floor plans\): 0/)).toBeVisible();
  await page.goto("/twin");
  await expect(page.getByText(/Nothing yet/)).toBeVisible();
});
