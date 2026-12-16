import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { buildTwin, findSpaces, provisionalLabels } from "../../../web/src/lib/floorplan/pipeline";
import { TwinModel, DEFAULT_WEIGHTS, NO_FIXES, DOOR } from "../../../web/src/lib/twin/model";
import { twinData } from "./helpers";
import { FIX, loadCV, loadPng } from "../floorplan/helpers";

// "Try it" (3D view): making things worse must move the physics the right way, and leave everything else alone.
let tm: TwinModel;
beforeAll(async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, loadPng(path.join(FIX, "test_plan_used.png")), {});
  const twin = buildTwin(cv, spaces, provisionalLabels(cv, spaces), {} as never, {}, true);
  tm = new TwinModel(twinData(twin.network));
}, 180_000);

const hallMeanL = () => {
  let s = 0, n = 0;
  for (let k = 0; k < tm.N; k++) if (tm.cellSLI[k] >= 0) (s += tm.cellL[k]), n++;
  return s / n;
};

describe("Try it changes (synthetic plan)", () => {
  it("no changes = identical output to before (empty louder/fuller lists change nothing)", () => {
    tm.compute(1, DEFAULT_WEIGHTS, NO_FIXES);
    const a = tm.cellSLI.slice(), la = tm.currentLoad();
    tm.compute(1, DEFAULT_WEIGHTS, { ...NO_FIXES, louder: [], fuller: [], busyHalls: false });
    expect(tm.cellSLI).toEqual(a);
    expect(tm.currentLoad()).toBe(la);
  });
  it("a louder classroom is +10 dB and leaks into the hallway outside its door", () => {
    const room = tm.d.rooms.find((r) => r.type === "classroom" && r.reachable)!;
    tm.compute(0, DEFAULT_WEIGHTS, NO_FIXES);
    const L0 = tm.roomVals[room.i]!.L, h0 = hallMeanL(), load0 = tm.currentLoad();
    // hallway cells right at this room's doors
    const near: number[] = [];
    const dist = tm.bfsFrom(room.i);
    for (let k = 0; k < tm.N; k++) if (dist[k] <= 2 && tm.cellSLI[k] >= 0) near.push(k);
    const nearBefore = near.map((k) => tm.cellL[k]);
    tm.compute(0, DEFAULT_WEIGHTS, { ...NO_FIXES, louder: [room.i] });
    expect(tm.roomVals[room.i]!.L).toBeCloseTo(L0 + 10, 5);
    expect(near.length).toBeGreaterThan(0);
    const nearAfter = near.map((k) => tm.cellL[k]);
    expect(Math.max(...nearAfter.map((v, j) => v - nearBefore[j]))).toBeGreaterThan(0.5);
    expect(hallMeanL()).toBeGreaterThanOrEqual(h0);
    expect(tm.currentLoad()).toBeGreaterThan(load0);
  });
  it("a fuller room is more crowded; busier hallways raise hallway load", () => {
    const room = tm.d.rooms.find((r) => r.type === "classroom" && r.reachable)!;
    tm.compute(0, DEFAULT_WEIGHTS, NO_FIXES);
    const d0 = tm.roomVals[room.i]!.den, s0 = tm.roomVals[room.i]!.SLI;
    tm.compute(0, DEFAULT_WEIGHTS, { ...NO_FIXES, fuller: [room.i] });
    expect(tm.roomVals[room.i]!.den).toBeCloseTo(2 * d0, 5);
    expect(tm.roomVals[room.i]!.SLI).toBeGreaterThan(s0);
    tm.compute(1, DEFAULT_WEIGHTS, NO_FIXES);
    const b0 = tm.currentLoad();
    tm.compute(1, DEFAULT_WEIGHTS, { ...NO_FIXES, busyHalls: true });
    expect(tm.currentLoad()).toBeGreaterThan(b0);
    expect(DOOR).toBe(65535);
  });
});
