import { beforeAll, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildTwin, findSpaces } from "../../../web/src/lib/floorplan/pipeline";
import { guessBySize } from "../../../web/src/lib/floorplan/labels";
import { TwinModel, DEFAULT_WEIGHTS } from "../../../web/src/lib/twin/model";
import { Router } from "../../../web/src/lib/twin/routing";
import { FIX, loadCV, loadPng } from "../floorplan/helpers";
import { twinData } from "./helpers";

/*
  Identical-output rule for routing speedups: the exact cell paths of every room-to-room trip (calm, shortest,
  alternatives) on the synthetic plan are fingerprinted. Re-record only for intentional changes: UPDATE_GOLDEN=1.
*/
const FILE = path.join(FIX, "routes_golden.json");
let tm: TwinModel;
beforeAll(async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, loadPng(path.join(FIX, "test_plan_used.png")), {});
  const corr = JSON.parse(readFileSync(path.resolve(FIX, "../../../floorplan_tool/test_corrections.json"), "utf8"));
  tm = new TwinModel(twinData(buildTwin(cv, spaces, guessBySize(spaces.regions, spaces.scale), corr, {}).network));
}, 120_000);

it("route paths are identical to the recorded golden", () => {
  const router = new Router(tm);
  const rooms = tm.d.rooms.filter((r) => r.reachable && r.type !== "hallway");
  const h = createHash("sha256");
  for (const p of [0, 1, 2] as const) {
    tm.compute(p, DEFAULT_WEIGHTS);
    for (let i = 0; i < rooms.length; i += 2) for (let j = i + 1; j < rooms.length; j += 3) {
      const opts = { period: p, spots: [], avoid: [] };
      const calm = router.calmRoute(rooms[i], rooms[j], 12, opts)!;
      const short = router.route(rooms[i], rooms[j], 0, { ...opts, useAvoid: false })!;
      const alts = router.alternatives(rooms[i], rooms[j], calm, 12, opts);
      h.update(JSON.stringify([calm.path, short.path, alts.map((a) => a.path)]));
    }
  }
  const fp = h.digest("hex");
  if (process.env.UPDATE_GOLDEN || !existsSync(FILE)) writeFileSync(FILE, JSON.stringify({ fp }));
  expect(fp).toBe(JSON.parse(readFileSync(FILE, "utf8")).fp);
}, 300_000);
