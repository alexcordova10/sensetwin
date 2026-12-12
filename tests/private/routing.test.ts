import { it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildTwin, findSpaces, provisionalLabels, mergeClaudeLabels } from "../../web/src/lib/floorplan/pipeline";
import { flattenLighting } from "../../web/src/lib/floorplan/segment";
import { TwinModel } from "../../web/src/lib/twin/model";
import { runAudit } from "../../web/src/lib/twin/audit";
import { loadCV, loadPng } from "../unit/floorplan/helpers";
import { twinData } from "../unit/twin/helpers";
import { DEFAULT_WEIGHTS } from "../../web/src/lib/twin/model";

// Routing audit on OUR real twin (private; npm run audit:private). Uses Claude's saved labels + our corrections
// when present in data/private, otherwise the provisional (computer-vision only) twin.
const PRIV = path.resolve(import.meta.dirname, "../../data/private");
it.skipIf(!existsSync(path.join(PRIV, "golden/tj1_used.png")))("TJ floor 1 routing audit", async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, flattenLighting(cv, loadPng(path.join(PRIV, "golden/tj1_used.png"))).img, {});
  let labels = provisionalLabels(cv, spaces);
  const ans = path.join(PRIV, "golden/tj1_answers_tiles4.json");
  let source = "provisional (computer vision only)";
  if (existsSync(ans)) {
    const regs = JSON.parse(readFileSync(ans, "utf8")).flatMap((a: { result?: { regions?: unknown[] } }) => a.result?.regions ?? []);
    if (regs.length) (labels = mergeClaudeLabels(labels, regs, spaces.regions, spaces.scale)), (source = "Claude labels + size check");
  }
  const corrPath = path.join(PRIV, "tj1_corrections.json");
  const corr = existsSync(corrPath) ? JSON.parse(readFileSync(corrPath, "utf8")) : {};
  const twin = buildTwin(cv, spaces, labels, corr, {});
  const tm = new TwinModel(twinData(twin.network));
  // speed budget: period/profile change -> recompute the whole building (target <= 300 ms incl. reroute)
  let t = performance.now();
  tm.compute(0, { noise: 2, echo: 1, crowding: 1 });
  const recomputeMs = Math.round(performance.now() - t);
  t = performance.now();
  tm.compute(2, DEFAULT_WEIGHTS);
  console.log("recompute ms:", recomputeMs, Math.round(performance.now() - t));
  const res = runAudit(tm, { maxTrips: 1200 });
  console.log("TJ labels:", source, "| corrections:", Object.keys(corr).join(",") || "none", "\nnetwork:", JSON.stringify(twin.network.stats).slice(0, 200), "\naudit:", res);
  expect(res.cutThroughs).toBe(0);
  expect(res.calmOverCap).toBe(0);
});
