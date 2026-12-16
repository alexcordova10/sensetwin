/// <reference lib="webworker" />
/*
  Twin model + routing, off the main thread. Holds one TwinModel (foot traffic, sound-leak distances and Monte
  Carlo draws are computed once per twin), recomputes the building when conditions change, and answers routes.
  Messages in:
    init     { data: TwinData }
    compute  { period, weights, fixes, readings, cellReadings }   -> room values + per-cell load and dBA + average load
    route    { from, to, via, K, spots, avoid, period, prevKey? } -> calm + shortest + alternatives + change note
    quiet    {}                                                    -> quietest reachable rooms
    watch    { weights }                                           -> the trip that changes most across period/profile
  Whole building (all floors, for the combined view and routes between floors):
    floorsInit    { floors: [{ id, floor, data, connectors }] }
    floorsCompute { period, weights, readings: { [floorId]: { readings, cellReadings } }, fixes?: { [floorId]: Fixes } }
                  -> per floor values + cells (load) + cellsL (dBA) + load / baseLoad (before "Try it" changes)
    floorsRoute   { from: { id, i }, to: { id, i }, K, period, elevator, avoid, spots: { [floorId]: Spot[] } } -> calm, short, options
    floorsBlockRadius { floorId, cell }                                  -> how wide "block this hallway" should be there
*/
import { DEFAULT_WEIGHTS, PERIOD_LABEL, TwinModel, hasChanges, NO_FIXES, type Fixes, type Period, type Spot, type TwinData, type Weights, type RoomReading, type CellReading } from "../lib/twin/model";
import { explainChange, Router, type AvoidGroup, type ChangeContext, type Route } from "../lib/twin/routing";
import { twinFixes } from "../lib/fixes";
import { connectorCell, planBetweenFloors, type Connector, type Floor, type FloorTrip } from "../lib/twin/floors";

let floors = new Map<string, Floor>();
// a route on one floor, shaped like a between-floors trip so the screen treats both the same way
const sameFloorTrip = (F: Floor, r: Route): FloorTrip => ({ legs: [{ floorId: F.id, floor: F.floor, route: r }], via: { name: "", kind: "stairs", floors: 0, sec: 0, load: 0 }, m: r.m, sec: r.sec, avg: r.avg, highPct: r.highPct, peak: r.peak });

let tm: TwinModel | null = null;
let router: Router | null = null;
let cond: { period: Period; weights: Weights; fixes?: Fixes; readings?: Record<string, RoomReading>; cellReadings?: CellReading[] } = { period: 1, weights: DEFAULT_WEIGHTS };
let prev: ChangeContext["prev"] = null;

const post = (data: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(data, transfer);

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      const t0 = performance.now();
      tm = new TwinModel(m.data as TwinData);
      router = new Router(tm);
      prev = null;
      // Warm-up: run a couple of routes once so the browser compiles the hot search loop before the user clicks
      // (the very first route in a fresh worker is otherwise several times slower).
      tm.compute(1, DEFAULT_WEIGHTS);
      const rs = tm.d.rooms.filter((r) => r.reachable && r.type !== "hallway" && r.type !== "lobby");
      for (let i = 0; i + 1 < Math.min(rs.length, 6); i += 2) {
        const o = { period: 1 as Period, spots: [] as Spot[], avoid: [] as AvoidGroup[] };
        const c = router.calmRoute(rs[i], rs[rs.length - 1 - i], 12, o);
        if (c) router.alternatives(rs[i], rs[rs.length - 1 - i], c, 12, o);
      }
      post({ id: m.id, type: "ready", ms: Math.round(performance.now() - t0), cellM: tm.cellM });
    } else if (m.type === "floorsInit") {
      floors = new Map();
      for (const f of m.floors as { id: string; floor: string; data: TwinData; connectors: Connector[] }[]) {
        const ftm = new TwinModel(f.data);
        floors.set(f.id, { id: f.id, floor: f.floor, tm: ftm, router: new Router(ftm), connectors: f.connectors ?? [] });
      }
      // where each staircase / elevator meets a hallway (the screen draws them there)
      const stairs = [...floors.values()].map((F) => ({ id: F.id, cells: F.connectors.map((c) => ({ ...c, cell: connectorCell(F, c) })) }));
      post({ id: m.id, type: "floorsReady", stairs });
    } else if (m.type === "floorsCompute") {
      const out = [];
      const transfer: Transferable[] = [];
      for (const F of floors.values()) {
        const rd = (m.readings ?? {})[F.id] ?? {};
        const fx = ((m.fixes ?? {})[F.id] ?? undefined) as Fixes | undefined;
        // with "Try it" changes, first the building as it is (for "before your changes"), then with them
        let baseLoad: number | undefined;
        if (hasChanges(fx)) {
          F.tm.compute(m.period, m.weights, NO_FIXES, rd.readings ?? {}, rd.cellReadings ?? []);
          baseLoad = F.tm.currentLoad();
        }
        F.tm.compute(m.period, m.weights, fx, rd.readings ?? {}, rd.cellReadings ?? []);
        const cells = F.tm.cellSLI.slice(), cellsL = F.tm.cellL.slice();
        transfer.push(cells.buffer, cellsL.buffer);
        out.push({ id: F.id, rooms: F.tm.d.rooms.map((r) => [r.i, F.tm.roomVals[r.i]] as const), cells, cellsL, load: F.tm.currentLoad(), baseLoad });
      }
      post({ id: m.id, type: "floorsComputed", floors: out }, transfer);
    } else if (m.type === "floorsRoute") {
      const A = floors.get(m.from.id), B = floors.get(m.to.id);
      if (!A || !B) throw new Error("That floor isn't loaded.");
      const a = A.tm.byI[m.from.i], b = B.tm.byI[m.to.i];
      const opts = (F: Floor) => ({ period: m.period as Period, spots: ((m.spots ?? {})[F.id] ?? []) as Spot[], avoid: (m.avoid ?? []) as AvoidGroup[], useAvoid: true });
      let calm: FloorTrip | null = null, short: FloorTrip | null = null, options: FloorTrip[] = [];
      if (A === B) {
        const s = A.router.route(a, b, 0, { ...opts(A), avoid: [], useAvoid: false });
        const c = A.router.calmRoute(a, b, m.K, opts(A), s);
        if (s && c) {
          calm = sameFloorTrip(A, c);
          short = sameFloorTrip(A, s);
          options = A.router.alternatives(a, b, c, m.K, opts(A)).map((r) => sameFloorTrip(A, r));
        }
      } else {
        const r = planBetweenFloors(A, a, B, b, m.K, opts, Boolean(m.elevator));
        if (r) ({ calm, short, options } = r);
      }
      post({ id: m.id, type: "floorsRoute", calm, short, options, none: !calm });
    } else if (m.type === "floorsBlockRadius") {
      const F = floors.get(m.floorId);
      post({ id: m.id, type: "floorsBlockRadius", r: F ? F.router.blockRadiusM(m.cell) : 7 });
    } else if (!tm || !router) {
      throw new Error("Twin not loaded");
    } else if (m.type === "compute") {
      const t0 = performance.now();
      cond = { period: m.period, weights: m.weights, fixes: m.fixes, readings: m.readings, cellReadings: m.cellReadings };
      let baseLoad: number | undefined;
      if (hasChanges(m.fixes)) {
        tm.compute(m.period, m.weights, NO_FIXES, m.readings as Record<string, RoomReading>, m.cellReadings as CellReading[]);
        baseLoad = tm.currentLoad();
      }
      tm.compute(m.period, m.weights, m.fixes as Fixes, m.readings as Record<string, RoomReading>, m.cellReadings as CellReading[]);
      const cells = tm.cellSLI.slice(), cellsL = tm.cellL.slice();
      const rooms = tm.d.rooms.map((r) => [r.i, tm!.roomVals[r.i]] as const);
      post({ id: m.id, type: "computed", rooms, cells, cellsL, load: tm.currentLoad(), baseLoad, quiet: tm.quietRooms(5).map((r) => r.i), ms: Math.round(performance.now() - t0) }, [cells.buffer, cellsL.buffer]);
    } else if (m.type === "route") {
      const t0 = performance.now();
      const from = tm.byI[m.from], to = tm.byI[m.to], via = m.via ? tm.byI[m.via] : null;
      const opts = { period: m.period as Period, spots: m.spots as Spot[], avoid: m.avoid as AvoidGroup[] };
      // shortest first, then reuse it inside the calm search (it's the same "shortest" the cap is measured from)
      const short = router.plan(from, to, via, 0, { ...opts, avoid: [], useAvoid: false });
      const calm = via ? router.plan(from, to, via, m.K, opts) : router.calmRoute(from, to, m.K, opts, short);
      if (!calm || !short) {
        post({ id: m.id, type: "route", none: true });
        return;
      }
      const alts = via ? [] : router.alternatives(from, to, calm, m.K, opts);
      const key = `${m.from}-${m.via ?? ""}-${m.to}`;
      const weightsKey = JSON.stringify(cond.weights);
      const blocks = (m.spots as Spot[]).filter((s) => s.kind === "avoid").length;
      const change = explainChange(router, tm, calm, { prev, key, period: m.period, weights: weightsKey, K: m.K, blocks }, (p) => PERIOD_LABEL[p]);
      const ghost = change?.changed && prev ? prev.path : null;
      prev = { key, path: calm.path, m: calm.m, highPct: calm.highPct, period: m.period, weights: weightsKey, K: m.K, blocks };
      post({ id: m.id, type: "route", calm, short, alts, change, ghost, onlyWay: router.usesBlocked(calm, m.spots, m.period), ms: Math.round(performance.now() - t0) });
    } else if (m.type === "blockRadius") {
      post({ id: m.id, type: "blockRadius", r: router.blockRadiusM(m.cell) });
    } else if (m.type === "fixPlan") {
      // Fix planner: building score now, with each fix alone, and with the chosen combination.
      const rooms = tm.d.rooms;
      // the user's own sound readings replace the estimates here too
      const rd = m.readings ?? {}, cr = m.cellReadings ?? [];
      const base = tm.buildingScore(m.weights, twinFixes([], rooms), rd, cr);
      const each: Record<string, number> = {};
      for (const id of m.ids as string[]) each[id] = base.score - tm.buildingScore(m.weights, twinFixes([id], rooms), rd, cr).score;
      const combo = (m.chosen as string[]).length ? tm.buildingScore(m.weights, twinFixes(m.chosen, rooms), rd, cr) : base;
      tm.compute(cond.period, cond.weights, cond.fixes, cond.readings, cond.cellReadings); // restore
      post({ id: m.id, type: "fixPlan", base, each, combo });
    } else if (m.type === "watch") {
      post({ id: m.id, type: "watch", ...findWatchTrip(m.weights as Weights) });
    }
  } catch (err) {
    post({ id: m.id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

/*
  "Watch it change": find a trip whose calm route changes most between passing period and class time (and, if
  given, between the default profile and the user's). Samples trips deterministically; restores conditions after.
*/
function findWatchTrip(userWeights: Weights): { from: number; to: number; diffPct: number; byPeriod: boolean } | Record<string, never> {
  if (!tm || !router) return {};
  const rooms = tm.d.rooms.filter((r) => r.reachable && !["hallway", "lobby"].includes(r.type));
  const pairs: [number, number][] = [];
  for (let i = 0; i < rooms.length; i += Math.max(1, Math.floor(rooms.length / 25))) for (let j = i + 7; j < rooms.length; j += Math.max(1, Math.floor(rooms.length / 8))) pairs.push([rooms[i].i, rooms[j].i]);
  const opts = (p: Period) => ({ period: p, spots: [] as Spot[], avoid: [] as AvoidGroup[] });
  const run = (p: Period, w: Weights) => {
    tm!.compute(p, w);
    return pairs.map(([a, b]) => router!.calmRoute(tm!.byI[a], tm!.byI[b], 12, opts(p)));
  };
  const A = run(1, DEFAULT_WEIGHTS), B = run(0, DEFAULT_WEIGHTS), C = run(1, userWeights);
  const ov = (x: Route | null, y: Route | null) => {
    if (!x || !y) return 1;
    const s = new Set(x.path);
    let n = 0;
    for (const k of y.path) if (s.has(k)) n++;
    return n / Math.max(x.path.length, y.path.length);
  };
  let best = { i: -1, d: 0, byPeriod: true };
  pairs.forEach((_, i) => {
    const dP = 1 - ov(A[i], B[i]), dW = 1 - ov(A[i], C[i]);
    if (dP > best.d) best = { i, d: dP, byPeriod: true };
    if (dW > best.d) best = { i, d: dW, byPeriod: false };
  });
  tm.compute(cond.period, cond.weights, cond.fixes, cond.readings, cond.cellReadings); // restore exactly
  if (best.i < 0) return {};
  return { from: pairs[best.i][0], to: pairs[best.i][1], diffPct: Math.round(best.d * 100), byPeriod: best.byPeriod };
}
