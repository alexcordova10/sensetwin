import { it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { findSpaces, provisionalLabels, buildTwin } from "../../web/src/lib/floorplan/pipeline";
import { flattenLighting } from "../../web/src/lib/floorplan/segment";
import { loadCV, loadPng } from "../unit/floorplan/helpers";

/*
  Identical-output rule on OUR real plan (private): fingerprint of the TJ twin (spaces, routing grid, widths,
  doorways, reachability, outlines). First run records data/private/golden/tj1_ts_golden.json; every later run
  (after a speedup) must match it exactly. Re-record only for intentional behaviour changes: UPDATE_GOLDEN=1.
*/
const PRIV = path.resolve(import.meta.dirname, "../../data/private/golden");
const sha = (a: ArrayBufferView) => createHash("sha256").update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest("hex").slice(0, 16);
it.skipIf(!existsSync(path.join(PRIV, "tj1_used.png")))("TJ floor 1 output identical to the recorded golden", async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, flattenLighting(cv, loadPng(path.join(PRIV, "tj1_used.png"))).img, {});
  const n = buildTwin(cv, spaces, provisionalLabels(cv, spaces), {}, {}, true).network;
  const fp = { grid: sha(n.grid), width: sha(n.width), disp: sha(n.disp), doors: n.doors.map((d) => [d.x, d.y, d.pass]), reachable: n.rooms.filter((r) => r.reachable).map((r) => r.id), outlines: createHash("sha256").update(JSON.stringify(n.rooms.map((r) => r.polygon))).digest("hex").slice(0, 16), stats: n.stats };
  const file = path.join(PRIV, "tj1_ts_golden.json");
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, JSON.stringify(fp));
  expect(fp).toEqual(JSON.parse(readFileSync(file, "utf8")));
});
