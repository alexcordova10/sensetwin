import { beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CV } from "../../../web/src/lib/floorplan/cvutil";
import { buildTwin, findSpaces, provisionalLabels, type Spaces, type Twin } from "../../../web/src/lib/floorplan/pipeline";
import { buildNetwork } from "../../../web/src/lib/floorplan/network";
import { FIX, golden, goldenArray, loadCV, loadPng } from "./helpers";

/*
  Floor plan port parity (synthetic test plan only).
  1. Every stage matches the Python reference (floorplan_tool/) pixel for pixel.
  2. The network matches Python's space count, doorway count and connected set.
  3. GOLDEN: a fingerprint of the TypeScript output. Any speedup must keep it identical (identical-output rule).
     Regenerate only for intentional behaviour changes: UPDATE_GOLDEN=1 npx vitest run tests/unit/floorplan
*/
const G = golden();
const corr = JSON.parse(readFileSync(path.resolve(FIX, "../../../floorplan_tool/test_corrections.json"), "utf8"));
const GOLDEN_TS = path.join(FIX, "ts_golden.json");
let cv: CV, spaces: Spaces, twin: Twin;
const timings: Record<string, number> = {};

beforeAll(async () => {
  ({ cv } = await loadCV());
  const img = loadPng(path.join(FIX, "test_plan_used.png"));
  spaces = findSpaces(cv, img, timings);
  const labels = Object.fromEntries(spaces.regions.map((r) => [String(r.id), { name: "", type: "" }]));
  void labels;
  // same starting labels as the reference run: size guess (Python labels.guess_by_size)
  const { guessBySize } = await import("../../../web/src/lib/floorplan/labels");
  twin = buildTwin(cv, spaces, guessBySize(spaces.regions, spaces.scale), corr, timings);
}, 120_000);

const sha = (a: ArrayBufferView) => createHash("sha256").update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest("hex").slice(0, 16);

describe("port parity with the Python reference", () => {
  it("stage 1 spaces are identical", () => {
    expect(sha(spaces.lab)).toBe(sha(goldenArray("lab1_segment", "i32")));
    expect(spaces.scale).toBeCloseTo(G.scale, 12);
  });
  it("after all repairs the spaces are identical", () => {
    expect(sha(twin.lab)).toBe(sha(goldenArray("lab6_split", "i32")));
    expect(twin.repairs).toEqual({ grown: G.grown, slivers: G.slivers, splits: G.splits });
    for (const k of Object.keys(G.labels)) expect([twin.labels[k]?.name, twin.labels[k]?.type]).toEqual([G.labels[k].name, G.labels[k].type]);
  });
  it("network: same spaces, doorways, connected set; library + 3 offices unreachable", () => {
    const s = twin.network.stats;
    expect([s.spaces, s.doors, s.walkable, s.connected, s.bridged_px]).toEqual([24, 19, 24, 20, 22]);
    expect([s.spaces, s.doors, s.connected]).toEqual([G.stats.spaces, G.stats.doors, G.stats.connected]);
    expect(new Set(s.unconnected)).toEqual(new Set(G.stats.unconnected));
    expect(s.unconnected).toContain("Library");
    const py = new Set(G.rooms.filter((r: { reachable: boolean }) => r.reachable).map((r: { id: number }) => r.id));
    expect(new Set(twin.network.rooms.filter((r) => r.reachable).map((r) => r.id))).toEqual(py);
  });
  it("routing grid: >= 99.5% of cells identical to Python (door paths may tie-break differently)", () => {
    const g = goldenArray("grid", "u16") as Uint16Array;
    let diff = 0;
    for (let i = 0; i < g.length; i++) if ((g[i] > 0) !== (twin.network.grid[i] > 0)) diff++;
    expect(diff / g.length).toBeLessThan(0.005);
  });
});

describe("golden output of the TypeScript pipeline (identical-output rule for speedups)", () => {
  it("matches ts_golden.json", () => {
    const n = twin.network;
    const fp = {
      lab: sha(twin.lab), grid: sha(n.grid), width: sha(n.width), disp: sha(n.disp),
      doors: n.doors.map((d) => [d.x, d.y, d.pass]),
      reachable: n.rooms.filter((r) => r.reachable).map((r) => r.id),
      outlines: createHash("sha256").update(JSON.stringify(n.rooms.map((r) => r.polygon))).digest("hex").slice(0, 16),
      stats: n.stats,
    };
    if (process.env.UPDATE_GOLDEN || !existsSync(GOLDEN_TS)) writeFileSync(GOLDEN_TS, JSON.stringify(fp, null, 1));
    expect(fp).toEqual(JSON.parse(readFileSync(GOLDEN_TS, "utf8")));
  });
});

describe("provisional twin (no AI labels, no edits)", () => {
  it("builds a usable network from computer vision alone, within the time budget", () => {
    const t: Record<string, number> = {};
    const t0 = performance.now();
    const tw = buildTwin(cv, spaces, provisionalLabels(cv, spaces), {}, t, true);
    const ms = performance.now() - t0 + (timings["grayscale"] ?? 0) + (timings["find spaces"] ?? 0);
    console.log("provisional twin ms", Math.round(ms), t);
    expect(tw.network.stats.connected).toBeGreaterThan(10);
    expect(ms).toBeLessThan(8000);
  });
});

void buildNetwork;
