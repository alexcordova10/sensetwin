import { describe, expect, it } from "vitest";
import { TwinModel, DEFAULT_WEIGHTS, DOOR, type TwinData } from "../../../web/src/lib/twin/model";
import { Router } from "../../../web/src/lib/twin/routing";
import { planBetweenFloors, stairSpeed, STAIR_RUN_M, type Floor } from "../../../web/src/lib/twin/floors";

// Two identical floors: a ring hallway with a room on each side. Stairs at the top-left and bottom-right corners.
function floorData(): TwinData {
  const w = 60, h = 40, grid = new Uint16Array(w * h), disp = new Uint16Array(w * h), width = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    const ring = x >= 5 && x < 55 && y >= 5 && y < 35 && !(x >= 10 && x < 50 && y >= 10 && y < 30);
    if (ring) (grid[k] = 1), (disp[k] = 1), (width[k] = 3);
    if (x < 5 && y >= 17 && y < 23) (grid[k] = 2), (disp[k] = 2);
    if (x >= 55 && y >= 17 && y < 23) (grid[k] = 3), (disp[k] = 3);
  }
  for (let y = 18; y < 22; y++) (grid[y * w + 4] = DOOR), (grid[y * w + 55] = DOOR);
  return { grid, disp, width, w, h, f: 2, scale: 1, rooms: [
    { i: 1, id: 10, name: "Ring hallway", type: "hallway", area_m2: 1200, perim_m: 400, cx: 60, cy: 40, reachable: true },
    { i: 2, id: 11, name: "Room A", type: "classroom", area_m2: 70, perim_m: 34, cx: 5, cy: 40, reachable: true },
    { i: 3, id: 12, name: "Room B", type: "classroom", area_m2: 70, perim_m: 34, cx: 115, cy: 40, reachable: true },
  ] };
}
const mk = (id: string, floor: string, stairs: { name: string; x: number; y: number; kind?: "stairs" | "elevator" }[]): Floor => {
  const tm = new TwinModel(floorData());
  tm.compute(1, DEFAULT_WEIGHTS);
  return { id, floor, tm, router: new Router(tm), connectors: stairs.map((s, i) => ({ id: `${id}-${i}`, kind: s.kind ?? "stairs", ...s })) };
};
const opts = () => ({ period: 1 as const, spots: [], avoid: [] });

describe("routes between floors", () => {
  const conn = [{ name: "NW stair", x: 14, y: 14 }, { name: "SE stair", x: 104, y: 64 }, { name: "Elevator", x: 104, y: 14, kind: "elevator" as const }];
  const F1 = mk("f1", "1", conn), F2 = mk("f2", "2", conn);
  it("goes Room A (floor 1) -> a staircase -> Room B (floor 2), hallways only, within the length cap", () => {
    const r = planBetweenFloors(F1, F1.tm.byI[2], F2, F2.tm.byI[3], 12, opts)!;
    expect(r).toBeTruthy();
    expect(r.calm.legs).toHaveLength(2);
    expect(r.calm.legs[0].floor).toBe("1");
    expect(r.calm.legs[1].floor).toBe("2");
    expect(["NW stair", "SE stair"]).toContain(r.calm.via.name);
    expect(r.calm.legs.every((l) => !l.route.cutThrough)).toBe(true);
    expect(r.calm.m).toBeLessThanOrEqual(r.short.m * 1.35 + 15 + 1e-6);
    // the climb takes stair time: 8 m of stairs at the measured ascending speed
    expect(r.calm.via.sec).toBeGreaterThanOrEqual(STAIR_RUN_M / stairSpeed(0) - 1e-9);
    expect(r.calm.sec).toBeGreaterThan(r.calm.legs[0].route.sec + r.calm.legs[1].route.sec);
  });
  it("uses the elevator only when 'I have elevator access' is on", () => {
    expect(planBetweenFloors(F1, F1.tm.byI[2], F2, F2.tm.byI[3], 12, opts, false)!.calm.via.kind).toBe("stairs");
    const e = planBetweenFloors(F1, F1.tm.byI[2], F2, F2.tm.byI[3], 12, opts, true)!;
    expect(e.calm.via.kind).toBe("elevator");
    expect(e.calm.via.name).toBe("Elevator");
  });
  it("only uses stairs that exist on both floors", () => {
    const G2 = mk("g2", "2", [{ name: "SE stair", x: 104, y: 64 }]);
    expect(planBetweenFloors(F1, F1.tm.byI[2], G2, G2.tm.byI[3], 12, opts)!.calm.via.name).toBe("SE stair");
    const H2 = mk("h2", "2", [{ name: "Some other stair", x: 104, y: 64 }]);
    expect(planBetweenFloors(F1, F1.tm.byI[2], H2, H2.tm.byI[3], 12, opts)).toBeNull();
  });
  it("crowded stairs are slower: stair speed 0.57 m/s free, lower with density", () => {
    expect(stairSpeed(0)).toBeCloseTo(0.57, 6);
    expect(stairSpeed(2)).toBeCloseTo(0.57 - 0.154, 6);
    expect(stairSpeed(10)).toBe(0.15);
  });
});
