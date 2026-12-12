import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildTwin, findSpaces } from "../../../web/src/lib/floorplan/pipeline";
import { guessBySize } from "../../../web/src/lib/floorplan/labels";
import { TwinModel, DEFAULT_WEIGHTS } from "../../../web/src/lib/twin/model";
import { twinData } from "./helpers";
import { Router } from "../../../web/src/lib/twin/routing";
import { runAudit, type AuditResult } from "../../../web/src/lib/twin/audit";
import { FIX, loadCV, loadPng } from "../floorplan/helpers";

// Routing audit on the SYNTHETIC plan (spec section 14). The same audit runs on our real twin via npm run audit:private.
let tm: TwinModel, res: AuditResult;


beforeAll(async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, loadPng(path.join(FIX, "test_plan_used.png")), {});
  const corr = JSON.parse(readFileSync(path.resolve(FIX, "../../../floorplan_tool/test_corrections.json"), "utf8"));
  const twin = buildTwin(cv, spaces, guessBySize(spaces.regions, spaces.scale), corr, {});
  tm = new TwinModel(twinData(twin.network));
  res = runAudit(tm, { maxTrips: 400 });
  console.log("synthetic audit", res);
}, 180_000);

describe("routing audit (synthetic plan)", () => {
  it("every trip uses hallways only: 0 cut-throughs, 0 failures", () => {
    expect(res.cutThroughs).toBe(0);
    expect(res.failures).toBe(0);
    expect(res.hallwayOnly + res.lastResort).toBe(res.trips);
  });
  it("routes are efficient: median shortest/straight-line <= 1.5", () => expect(res.medianDetour).toBeLessThanOrEqual(1.5));
  it("no calm route over the cap (+35%, +15 m)", () => expect(res.calmOverCap).toBe(0));
  it("blocking the middle of a calm route changes it or says it's the only way", () => {
    expect(res.blockChanged + res.blockOnlyWay).toBe(res.blockTests);
  });
  it("a route takes <= 150 ms", () => expect(res.msPerRoute).toBeLessThan(150));
  it("never routes through classrooms: the library (doors only into classrooms) is unreachable", () => {
    const lib = tm.d.rooms.find((r) => r.name === "Library")!;
    expect(lib.reachable).toBe(false);
  });
  it("room estimates come with ranges and sources", () => {
    const gym = tm.d.rooms.find((r) => r.type === "gym")!;
    tm.compute(0, DEFAULT_WEIGHTS); // class time: PE noise levels are published (literature)
    const v = tm.roomVals[gym.i]!;
    expect(v.range.SLI[0]).toBeLessThanOrEqual(v.SLI + 1e-9);
    expect(v.range.SLI[1]).toBeGreaterThanOrEqual(v.SLI - 1e-9);
    expect(v.RT).toBeGreaterThan(1.5); // hard gym
    expect(v.sources.noise).toBe("literature");
    tm.compute(1, DEFAULT_WEIGHTS); // passing time: no study found, so it must say "assumption"
    expect(tm.roomVals[gym.i]!.sources.noise).toBe("assumption");
    void Router;
  });
});
