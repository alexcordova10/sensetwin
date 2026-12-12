import { it } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";
import { buildTwin, findSpaces, provisionalLabels } from "../../web/src/lib/floorplan/pipeline";
import { flattenLighting } from "../../web/src/lib/floorplan/segment";
import { TwinModel, DEFAULT_WEIGHTS } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";
import { loadCV, loadPng } from "../unit/floorplan/helpers";
import { twinData } from "../unit/twin/helpers";

// Route speed on the real plan: a full request = shortest + calm + 2 alternatives (what the app does per click).
const PRIV = path.resolve(import.meta.dirname, "../../data/private");
it.skipIf(!existsSync(path.join(PRIV, "golden/tj1_used.png")))("TJ route request speed", async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, flattenLighting(cv, loadPng(path.join(PRIV, "golden/tj1_used.png"))).img, {});
  const tm = new TwinModel(twinData(buildTwin(cv, spaces, provisionalLabels(cv, spaces), {}, {}, true).network));
  tm.compute(1, DEFAULT_WEIGHTS);
  const router = new Router(tm);
  const rooms = tm.d.rooms.filter((r) => r.reachable && r.type !== "hallway");
  const opts = { period: 1 as const, spots: [], avoid: [] };
  const times: number[] = [];
  for (let i = 0; i < 40; i++) {
    const a = rooms[(i * 7) % rooms.length], b = rooms[(i * 13 + 5) % rooms.length];
    if (a === b) continue;
    const t = performance.now();
    const s = router.route(a, b, 0, { ...opts, useAvoid: false });
    const c = router.calmRoute(a, b, 12, opts, s);
    if (c) router.alternatives(a, b, c, 12, opts);
    times.push(performance.now() - t);
  }
  times.sort((x, y) => x - y);
  console.log("TJ full route request ms: first", Math.round(times[0]), "median", Math.round(times[times.length >> 1]), "p90", Math.round(times[Math.floor(times.length * 0.9)]), "max", Math.round(times.at(-1)!));
});
