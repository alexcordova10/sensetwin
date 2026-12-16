import { describe, expect, it } from "vitest";
import { TwinModel, DEFAULT_WEIGHTS, DOOR, type TwinData, type Spot } from "../../../web/src/lib/twin/model";
import { Router } from "../../../web/src/lib/twin/routing";

/*
  A tiny building with a RING hallway (two equal ways around) and two classrooms on opposite sides.
  Acceptance (spec step 7): a loud spot placed on the calm route makes the route switch sides; a blocked hallway does too.
*/
function ringBuilding(): TwinData {
  const w = 60, h = 40, grid = new Uint16Array(w * h), disp = new Uint16Array(w * h), width = new Uint8Array(w * h);
  const HALL = 1, A = 2, B = 3;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    const ring = x >= 5 && x < 55 && y >= 5 && y < 35 && !(x >= 10 && x < 50 && y >= 10 && y < 30);
    if (ring) (grid[k] = HALL), (disp[k] = HALL), (width[k] = 3);
    if (x >= 0 && x < 5 && y >= 17 && y < 23) (grid[k] = A), (disp[k] = A);
    if (x >= 55 && x < 60 && y >= 17 && y < 23) (grid[k] = B), (disp[k] = B);
  }
  // doorways between rooms and the ring
  for (let y = 18; y < 22; y++) {
    grid[y * w + 4] = DOOR;
    grid[y * w + 55] = DOOR;
  }
  return {
    grid, disp, width, w, h, f: 2, scale: 1, // 1 m² per plan pixel -> 2 m per grid cell (building ~120 m across)
    rooms: [
      { i: HALL, id: 10, name: "Ring hallway", type: "hallway", area_m2: 120, perim_m: 200, cx: 60, cy: 40, reachable: true },
      { i: A, id: 11, name: "Room A", type: "classroom", area_m2: 70, perim_m: 34, cx: 5, cy: 40, reachable: true },
      { i: B, id: 12, name: "Room B", type: "classroom", area_m2: 70, perim_m: 34, cx: 115, cy: 40, reachable: true },
    ],
  };
}

const sideOf = (path: number[], w: number) => {
  const ys = path.map((k) => Math.floor(k / w));
  return ys.some((y) => y < 10) ? "top" : ys.some((y) => y >= 30) ? "bottom" : "middle";
};

describe("your own spots change routes", () => {
  const tm = new TwinModel(ringBuilding());
  tm.compute(1, DEFAULT_WEIGHTS);
  const router = new Router(tm);
  const [a, b] = [tm.byI[2], tm.byI[3]];
  const base = router.calmRoute(a, b, 12, { period: 1, spots: [], avoid: [] })!;
  const side = sideOf(base.path, 60);
  const mid = base.path[base.path.length >> 1];
  const at = { x: ((mid % 60) + 0.5) * 2, y: (Math.floor(mid / 60) + 0.5) * 2 };

  it("a loud spot on the calm route makes it go the other way", () => {
    const loud: Spot = { id: "l", ...at, kind: "loud", period: 1, label: "loud" };
    const r = router.calmRoute(a, b, 12, { period: 1, spots: [loud], avoid: [] })!;
    expect(sideOf(r.path, 60)).not.toBe(side);
  });
  it("the loud spot only matters at its time of day", () => {
    const loud: Spot = { id: "l", ...at, kind: "loud", period: 0, label: "loud at class time" };
    const r = router.calmRoute(a, b, 12, { period: 1, spots: [loud], avoid: [] })!;
    expect(sideOf(r.path, 60)).toBe(side);
  });
  it("blocking the hallway also reroutes the SHORTEST route", () => {
    const short = router.route(a, b, 0, { period: 1, spots: [], avoid: [], useAvoid: false })!;
    const m = short.path[short.path.length >> 1];
    const block: Spot = { id: "b", x: ((m % 60) + 0.5) * 2, y: (Math.floor(m / 60) + 0.5) * 2, kind: "avoid", period: -1, label: "block", r: 7 };
    const r = router.route(a, b, 0, { period: 1, spots: [block], avoid: [], useAvoid: false })!;
    expect(sideOf(r.path, 60)).not.toBe(sideOf(short.path, 60));
  });
});

describe("time-weighted route scores", () => {
  it("a crowded stretch counts for longer than an empty one; walking time is reported", () => {
    const tm = new TwinModel(ringBuilding());
    tm.compute(1, DEFAULT_WEIGHTS);
    const R = new Router(tm);
    const r = R.calmRoute(tm.byI[2], tm.byI[3], 12, { period: 1, spots: [], avoid: [] })!;
    expect(r.sec).toBeGreaterThan(r.m / 1.35); // never faster than free walking speed
    // make half the route very crowded: the time-weighted average moves toward that half's load
    const half = r.path.slice(0, r.path.length >> 1);
    for (const k of half) tm.cellDen[k] = 3;
    const r2 = R.stats(r.path, tm.byI[2], tm.byI[3], 0);
    expect(r2.sec).toBeGreaterThan(r.sec);
    const firstHalfAvg = half.filter((k) => tm.cellSLI[k] >= 0).reduce((s, k) => s + tm.cellSLI[k], 0) / half.filter((k) => tm.cellSLI[k] >= 0).length;
    expect(Math.abs(r2.avg - firstHalfAvg)).toBeLessThan(Math.abs(r2.avgByDistance - firstHalfAvg));
  });
});
