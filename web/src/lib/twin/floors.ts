/*
  Routes between floors. Each floor is its own twin; stairs and elevators marked on each floor with the SAME name
  connect them (e.g. "SW stair" on floor 1 and on floor 2).

  A trip from floor A to floor B = route to a shared staircase on A, the climb, route from that staircase on B.
  - Which staircase: every shared one is tried; the calm choice uses the same calm-route cost as a normal route,
    within the usual cap (at most +35% and +15 m over the shortest trip). Hallway-only rules apply on each floor.
  - Elevators are used only when the person turns on "I have elevator access" (an accommodation); otherwise stairs.
  - Scoring is integrated over time like every route: the climb adds its own walking time and the stairwell's load.

  Stair climb: horizontal speed going up stairs v = 0.57 - 0.077 * density m/s (Pouw et al. 2023, measured at
  Eindhoven Central Station, arXiv 2307.15609), floor of 0.15 m/s. Stair travel per floor ≈ 8 m: about 22 steps at the
  building code's 7 in max riser / 11 in min tread (IBC 1011.5.2) for an assumed ~4 m floor-to-floor height.
  Elevator trip: an assumed 45 s (waiting + ride) per trip, labeled as an assumption.
*/
import { HALLWAY_TYPES, type Period, type TwinModel, type TwinRoom } from "./model";
import { MAX_EXTRA, MAX_EXTRA_M, Router, type Route, type RouteOpts } from "./routing";

export type Connector = { id: string; name: string; kind: "stairs" | "elevator"; x: number; y: number }; // plan pixels
export type Floor = { id: string; floor: string; tm: TwinModel; router: Router; connectors: Connector[] };

export const STAIR_RUN_M = 8;
export const ELEVATOR_SEC = 45;
export const stairSpeed = (den: number) => Math.max(0.15, 0.57 - 0.077 * Math.max(den, 0));
export const level = (floor: string) => {
  const n = parseFloat(floor);
  return Number.isFinite(n) ? n : 0;
};

// The walkable hallway cell nearest a connector (within 12 m: a stairwell's door can be that far from the middle of
// the stairs), or -1 if it isn't next to a hallway.
export const CONNECT_M = 12;
export function connectorCell(fl: Floor, c: Connector): number {
  const { w, h, f, grid } = fl.tm.d;
  const cx = Math.floor(c.x / f), cy = Math.floor(c.y / f), R = Math.ceil(CONNECT_M / fl.tm.cellM);
  let best = -1, bd = Infinity;
  for (let y = Math.max(0, cy - R); y <= Math.min(h - 1, cy + R); y++)
    for (let x = Math.max(0, cx - R); x <= Math.min(w - 1, cx + R); x++) {
      const k = y * w + x, g = grid[k];
      const r = fl.tm.byI[g];
      if (!fl.tm.walkCell[k] || !r || !HALLWAY_TYPES.has(r.type)) continue;
      const dd = (x - cx) ** 2 + (y - cy) ** 2;
      if (dd <= R * R && dd < bd) (bd = dd), (best = k);
    }
  return best;
}

export type FloorLeg = { floorId: string; floor: string; route: Route };
export type FloorTrip = {
  legs: FloorLeg[];
  via: { name: string; kind: "stairs" | "elevator"; floors: number; sec: number; load: number };
  m: number; sec: number; avg: number; highPct: number; peak: number;
};

// Combine legs + the climb into one trip, scored over time.
function trip(legs: FloorLeg[], via: FloorTrip["via"]): FloorTrip {
  const r = legs.map((l) => l.route);
  const sec = r.reduce((s, x) => s + x.sec, 0) + via.sec;
  const avg = (r.reduce((s, x) => s + x.avg * x.sec, 0) + via.load * via.sec) / Math.max(sec, 1e-9);
  const high = r.reduce((s, x) => s + (x.highPct / 100) * x.sec, 0) + (via.load >= 60 ? via.sec : 0);
  return { legs, via, m: r.reduce((s, x) => s + x.m, 0) + (via.kind === "stairs" ? STAIR_RUN_M * via.floors : 0), sec, avg, highPct: (100 * high) / Math.max(sec, 1e-9), peak: Math.max(via.load, ...r.map((x) => x.peak)) };
}

// Plan a trip between rooms on two different floors. Every floor's model must already be computed for `opts.period`.
export function planBetweenFloors(
  A: Floor, a: TwinRoom, B: Floor, b: TwinRoom, K: number,
  opts: (fl: Floor) => RouteOpts, elevator = false,
): { calm: FloorTrip; short: FloorTrip; options: FloorTrip[] } | null {
  const floors = Math.abs(level(A.floor) - level(B.floor)) || 1;
  const kind = elevator ? "elevator" : "stairs";
  const names = A.connectors.filter((c) => c.kind === kind).map((c) => c.name).filter((n) => B.connectors.some((c) => c.kind === kind && c.name === n));
  type Cand = { calm: FloorTrip; short: FloorTrip; cost: number };
  const cands: Cand[] = [];
  for (const name of [...new Set(names)]) {
    const ca = A.connectors.find((c) => c.name === name && c.kind === kind)!, cb = B.connectors.find((c) => c.name === name && c.kind === kind)!;
    const ka = connectorCell(A, ca), kb = connectorCell(B, cb);
    if (ka < 0 || kb < 0) continue;
    const pa = { cell: ka, name }, pb = { cell: kb, name };
    const oa = opts(A), ob = opts(B);
    const s1 = A.router.route(a, pa, 0, { ...oa, avoid: [], useAvoid: false }), s2 = B.router.route(pb, b, 0, { ...ob, avoid: [], useAvoid: false });
    if (!s1 || !s2) continue;
    const c1 = A.router.calmRoute(a, pa, K, oa, s1), c2 = B.router.calmRoute(pb, b, K, ob, s2);
    if (!c1 || !c2) continue;
    // the climb: stairwell load = average of the two landings; time from stair speed at the landings' crowding
    const landLoad = (A.tm.cellSLI[ka] + B.tm.cellSLI[kb]) / 2;
    const landDen = (A.tm.cellDen[ka] + B.tm.cellDen[kb]) / 2;
    const sec = elevator ? ELEVATOR_SEC : (STAIR_RUN_M * floors) / stairSpeed(landDen);
    const via = { name, kind, floors, sec, load: landLoad } as FloorTrip["via"];
    const legsOf = (r1: Route, r2: Route): FloorLeg[] => [{ floorId: A.id, floor: A.floor, route: r1 }, { floorId: B.id, floor: B.floor, route: r2 }];
    // calm-route cost of the climb, in the same units as the legs (cells), weighted by the stairwell's load
    const climbCells = (elevator ? 0 : (STAIR_RUN_M * floors) / A.tm.cellM) * (1 + K * ((A.tm.cellV2[ka] + B.tm.cellV2[kb]) / 2));
    cands.push({ calm: trip(legsOf(c1, c2), via), short: trip(legsOf(s1, s2), via), cost: (c1.cost ?? 0) + (c2.cost ?? 0) + climbCells });
  }
  if (!cands.length) return null;
  const short = cands.reduce((x, y) => (y.short.m < x.short.m ? y : x)).short;
  const cap = short.m * (1 + MAX_EXTRA) + MAX_EXTRA_M;
  const ok = cands.filter((c) => c.calm.m <= cap).sort((x, y) => x.cost - y.cost);
  const calm = ok.length ? ok[0].calm : short;
  // "Other ways to go": the next-best staircases that also fit the length limit
  const options = ok.slice(1, 4).map((c) => c.calm);
  return { calm, short, options };
}

export const FLOOR_PERIODS: Period[] = [0, 1, 2];
