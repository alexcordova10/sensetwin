import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { buildTwin, findSpaces, provisionalLabels } from "../../../web/src/lib/floorplan/pipeline";
import { TwinModel, DEFAULT_WEIGHTS } from "../../../web/src/lib/twin/model";
import { TWIN_FIX_IDS, twinFixes } from "../../../web/src/lib/fixes";
import { twinData } from "./helpers";
import { FIX, loadCV, loadPng } from "../floorplan/helpers";

// Every fix in the Fix planner must actually move the physics (except the quiet room, which isn't modeled).
let tm: TwinModel;
beforeAll(async () => {
  const { cv } = await loadCV();
  const spaces = findSpaces(cv, loadPng(path.join(FIX, "test_plan_used.png")), {});
  const twin = buildTwin(cv, spaces, provisionalLabels(cv, spaces), {} as never, {}, true); // what the browser builds before AI labels
  tm = new TwinModel(twinData(twin.network));
}, 180_000);

describe("fix planner physics (synthetic plan)", () => {
  it("each fix lowers the building score when the building has that kind of room", () => {
    const rooms = tm.d.rooms;
    const base = tm.buildingScore(DEFAULT_WEIGHTS, twinFixes([], rooms)).score;
    const types = new Set(rooms.map((r) => r.type));
    const gain: Record<string, number> = {};
    for (const id of TWIN_FIX_IDS) gain[id] = base - tm.buildingScore(DEFAULT_WEIGHTS, twinFixes([id], rooms)).score;
    console.log("types", [...types].join(","), "base", base.toFixed(2), gain);
    expect(gain.staggered_passing).toBeGreaterThan(0);
    expect(gain.panels_hallways).toBeGreaterThan(0);
    if (types.has("classroom")) expect(gain.ceiling_tiles).toBeGreaterThan(0);
    if (types.has("cafeteria")) expect(gain.panels_cafeteria).toBeGreaterThan(0);
    const all = base - tm.buildingScore(DEFAULT_WEIGHTS, twinFixes([...TWIN_FIX_IDS], rooms)).score;
    expect(all).toBeGreaterThan(gain.staggered_passing);
  });
  it("your own sound readings change the building score (a loud reading in a classroom raises its load)", () => {
    const room = tm.d.rooms.find((r) => r.type === "classroom" && r.reachable)!;
    const base = tm.buildingScore(DEFAULT_WEIGHTS, twinFixes([], tm.d.rooms)).score;
    const loud = { [`${room.id}_0`]: { L: 85 }, [`${room.id}_1`]: { L: 85 }, [`${room.id}_2`]: { L: 85 } };
    const withReading = tm.buildingScore(DEFAULT_WEIGHTS, twinFixes([], tm.d.rooms), loud).score;
    expect(withReading).toBeGreaterThan(base);
  });
});
