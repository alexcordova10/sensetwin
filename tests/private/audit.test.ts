import { beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { findSpaces, provisionalLabels, buildTwin, type Spaces } from "../../web/src/lib/floorplan/pipeline";
import type { CV } from "../../web/src/lib/floorplan/cvutil";
import { loadCV, loadPng, samePartition } from "../unit/floorplan/helpers";

// Private audit on our school's real plan (npm run audit:private). Reads data/private only.
const PRIV = path.resolve(import.meta.dirname, "../../data/private");
const has = existsSync(path.join(PRIV, "golden/tj1_used.png"));
let cv: CV, spaces: Spaces;
const T: Record<string, number> = {};

describe.skipIf(!has)("TJHSST floor 1 (private)", () => {
  beforeAll(async () => {
    ({ cv } = await loadCV());
    spaces = findSpaces(cv, loadPng(path.join(PRIV, "golden/tj1_used.png")), T);
  });
  it("stage 1 spaces identical to the Python reference", () => {
    const b = gunzipSync(readFileSync(path.join(PRIV, "golden/tj1_lab1.bin.gz")));
    const py = new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    let diff = 0;
    for (let i = 0; i < py.length; i++) if (py[i] !== spaces.lab[i]) diff++;
    const part = samePartition(spaces.lab, py);
    let zeroDiff = 0;
    for (let i = 0; i < py.length; i++) if ((py[i] === 0) !== (spaces.lab[i] === 0)) zeroDiff++;
    console.log("spaces", spaces.regions.length, "id differences", diff, "partition mismatches", part.mismatched, "space-vs-background differences", zeroDiff, "timings", T);
    expect(part.mismatched).toBe(0);
  });
  it("provisional twin (no AI) builds within budget", () => {
    const t: Record<string, number> = {};
    const t0 = performance.now();
    const tw = buildTwin(cv, spaces, provisionalLabels(cv, spaces), {}, t, true);
    const ms = performance.now() - t0 + T["grayscale"] + T["find spaces"];
    console.log("provisional ms", Math.round(ms), t, JSON.stringify(tw.network.stats).slice(0, 300));
    expect(ms).toBeLessThan(8000);
  });
});
