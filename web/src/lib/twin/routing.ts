/*
  Routes in the building twin (port of the viewer's routing, A* with a binary heap).

  Rules (non-negotiable):
  - Routes use only hallways, lobbies and doorway cells, plus the start and end rooms. Never through classrooms,
    labs, gyms (incl. wrestling/weight rooms), cafeteria, auditorium, restrooms, storage or mechanical rooms.
  - Last resort, with a visible note: staff rooms that open only into the library / a staff office may be reached
    through it (mode 1).
  - Calm routes add at most +35% (and +15 m) over the shortest route: the calm priority is relaxed until it fits.
  Cost of stepping onto a cell = 1 + K·(routing score)² + penalties (loud spots, "avoid going near", blocked
  hallways = 400, so blocking applies to every route, including the shortest).
*/
import { TypedMinHeap } from "../heap";
import { DOOR, HALLWAY_TYPES, type Period, type Spot, type TwinModel, type TwinRoom } from "./model";

export const NEVER_THROUGH = new Set(["classroom", "lab", "gym", "gym_small", "cafeteria", "auditorium", "restroom", "storage", "mechanical", "outdoor", "stairs", "unknown"]);
// Last resort only (mode 1, with a visible note): passing through the library or a staff office to reach a staff room
// that opens only into it. Nothing else may ever be passed through.
export const LAST_RESORT_THROUGH = new Set(["library", "office", "other"]);
export const MAX_EXTRA = 0.35;
export const MAX_EXTRA_M = 15;
export type AvoidGroup = "cafeteria" | "gym" | "mechanical" | "lobby";

export type RouteOpts = { period: Period; spots: Spot[]; avoid: AvoidGroup[]; mark?: Uint8Array | null; useAvoid?: boolean };
// A route end: a room, or one walkable cell (a stairwell / elevator spot when routing between floors).
export type Place = TwinRoom | { cell: number; name: string };
const isCell = (p: Place): p is { cell: number; name: string } => "cell" in p;
// avg / highPct are TIME-weighted: each step counts by how long you spend there (crowded halls are slower).
// sec = estimated walking time. avgByDistance = the old distance-weighted average, kept for comparison.
export type Route = { path: number[]; cost?: number; m: number; sec: number; avg: number; avgByDistance: number; peak: number; highPct: number; passed: string[]; mode: 0 | 1; cutThrough: boolean };

/*
  Walking speed vs crowding: Weidmann (1993), the most-cited pedestrian speed-density relation (free speed 1.34 m/s,
  gamma 1.913 per m², jam density 5.4 people per m²). Fitted mostly on adult, one-direction flows, so it's an
  assumption for school hallways (evidence: walk_speed_density_weidmann1993). Floor of 0.25 m/s (very packed halls
  still shuffle forward).
*/
export const FREE_SPEED = 1.34;
export function walkSpeed(den: number): number {
  if (!(den > 0)) return FREE_SPEED;
  if (den >= 5.4) return 0.25;
  return Math.max(0.25, FREE_SPEED * (1 - Math.exp(-1.913 * (1 / den - 1 / 5.4))));
}

export class Router {
  // SPEED (identical routes): per-room cell lists + bounding boxes computed once, and search buffers reused
  // between searches (a generation stamp replaces clearing them).
  private roomCells = new Map<number, { cells: number[]; bx0: number; by0: number; bx1: number; by1: number }>();
  private dist: Float64Array;
  private prev: Int32Array;
  private stamp: Uint32Array;
  private closedStamp: Uint32Array;
  private gen = 0;
  private heap = new TypedMinHeap();
  private penCache: { key: string; pen: Float64Array } | null = null;

  // All spot / "avoid going near" penalties for one request, precomputed into one array (same values as before).
  private penalties(opts: RouteOpts): Float64Array | null {
    const useAvoid = Boolean(opts.useAvoid && opts.avoid.length);
    const rel = opts.spots.filter((s) => (s.kind === "loud" || s.kind === "avoid") && (s.period === -1 || s.period === opts.period));
    if (!useAvoid && !rel.length) return null;
    const key = JSON.stringify([rel, useAvoid ? opts.avoid : [], opts.period]);
    if (this.penCache?.key === key) return this.penCache.pen;
    const spotP = this.spotPenalties(opts), avoidP = this.avoidPenalty(opts);
    const pen = new Float64Array(this.tm.N);
    for (let k = 0; k < this.tm.N; k++) if (this.tm.d.grid[k]) pen[k] = avoidP(k) + spotP(k);
    this.penCache = { key, pen };
    return pen;
  }

  constructor(private tm: TwinModel) {
    const { grid, w } = tm.d;
    for (let k = 0; k < tm.N; k++) {
      const g = grid[k];
      if (!g || g === DOOR) continue;
      let rc = this.roomCells.get(g);
      const x = k % w, y = (k / w) | 0;
      if (!rc) this.roomCells.set(g, (rc = { cells: [], bx0: x, by0: y, bx1: x, by1: y }));
      rc.cells.push(k);
      if (x < rc.bx0) rc.bx0 = x;
      if (x > rc.bx1) rc.bx1 = x;
      if (y < rc.by0) rc.by0 = y;
      if (y > rc.by1) rc.by1 = y;
    }
    this.dist = new Float64Array(tm.N);
    this.prev = new Int32Array(tm.N);
    this.stamp = new Uint32Array(tm.N);
    this.closedStamp = new Uint32Array(tm.N);
  }

  private kXY(k: number): [number, number] {
    const { w, f } = this.tm.d;
    return [((k % w) + 0.5) * f, (((k / w) | 0) + 0.5) * f];
  }

  private pxToM = (px: number) => px * Math.sqrt(this.tm.d.scale);

  // Penalties near the user's own spots: loud spots (within ~12 m, at that time) and blocked hallways.
  private spotPenalties(opts: RouteOpts): (k: number) => number {
    const loud = opts.spots.filter((s) => s.kind === "loud" && (s.period === -1 || s.period === opts.period));
    const blocks = opts.spots.filter((s) => s.kind === "avoid" && (s.period === -1 || s.period === opts.period));
    if (!loud.length && !blocks.length) return () => 0;
    return (k) => {
      const [x, y] = this.kXY(k);
      let p = 0;
      for (const s of loud) {
        const d = this.pxToM(Math.hypot(x - s.x, y - s.y));
        if (d < 12) p += 35 * (1 - d / 12);
      }
      for (const s of blocks) if (this.pxToM(Math.hypot(x - s.x, y - s.y)) < (s.r ?? 7)) p += 400;
      return p;
    };
  }

  private avoidPenalty(opts: RouteOpts): (k: number) => number {
    if (!opts.useAvoid || !opts.avoid.length) return () => 0;
    const groups = new Set<string>(opts.avoid);
    const near = this.tm.sources.filter((s) => groups.has(s.group));
    const lobby = groups.has("lobby");
    const { grid } = this.tm.d;
    return (k) => {
      let p = 0;
      for (const s of near) {
        const d = s.dist[k];
        if (d < 65535 && d * this.tm.cellM < 20) p += 40 * (1 - (d * this.tm.cellM) / 20);
      }
      if (lobby) {
        const g = grid[k];
        if (g !== DOOR && this.tm.byI[g]?.type === "lobby") p += 30;
      }
      return p;
    };
  }

  route(from: Place, to: Place, K: number, opts: RouteOpts): Route | null {
    for (const mode of [0, 1] as const) {
      const r = this.routeMode(from, to, K, opts, mode);
      if (r) return r;
    }
    return null;
  }

  // Start / end cells and bounding box of a route end (a room's cells, or a single cell).
  private ends(p: Place) {
    if (!isCell(p)) return this.roomCells.get(p.i) ?? null;
    const w = this.tm.d.w, x = p.cell % w, y = (p.cell / w) | 0;
    return { cells: [p.cell], bx0: x, by0: y, bx1: x, by1: y };
  }

  private routeMode(from: Place, to: Place, K: number, opts: RouteOpts, mode: 0 | 1): Route | null {
    const { grid, w, h } = this.tm.d;
    const N = this.tm.N, tm = this.tm;
    // a cell end has no room index (-1): only walkable cells lead to it, and the search stops on that exact cell
    const fi = isCell(from) ? -1 : from.i, ti = isCell(to) ? -1 : to.i, endCell = isCell(to) ? to.cell : -1;
    const walk = tm.walkCell, v2 = tm.cellV2;
    const lastResort = mode === 1;
    const pen = this.penalties(opts), mark = opts.mark;
    // A* heuristic: straight-line cells to the destination room's bounding box (every step costs >= 1 per cell).
    const startRc = this.ends(from), endRc = this.ends(to);
    if (!startRc || !endRc) return null;
    const { bx0, by0, bx1, by1 } = endRc;
    // reusable buffers: a cell's dist/prev are valid only if its stamp equals this search's generation
    const g0 = ++this.gen;
    const dist = this.dist, prev = this.prev, stamp = this.stamp, closed = this.closedStamp;
    const heap = this.heap;
    heap.clear();
    for (const k of startRc.cells) {
      stamp[k] = g0;
      dist[k] = 0;
      prev[k] = -1;
      const x = k % w, y = (k / w) | 0;
      const dx = x < bx0 ? bx0 - x : x > bx1 ? x - bx1 : 0, dy = y < by0 ? by0 - y : y > by1 ? y - by1 : 0;
      heap.push(k, Math.hypot(dx, dy));
    }
    let end = -1;
    // neighbour offsets: 4 straight (cost x1) then 4 diagonal (cost x√2), same order as before
    const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], DS = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];
    const byI = tm.byI;
    while (heap.size) {
      const k = heap.pop();
      if (closed[k] === g0) continue;
      closed[k] = g0;
      if (endCell >= 0 ? k === endCell : grid[k] === ti) {
        end = k;
        break;
      }
      const x = k % w, y = (k / w) | 0, d = dist[k];
      for (let n = 0; n < 8; n++) {
        const xx = x + DX[n], yy = y + DY[n];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const kk = yy * w + xx;
        if (closed[kk] === g0) continue;
        const g = grid[kk];
        if (!g) continue;
        let through = 0;
        if (!(walk[kk] || g === fi || g === ti)) {
          // only the last-resort mode may step onto other spaces, and only library / staff offices
          if (!lastResort || byI[g] == null || !LAST_RESORT_THROUGH.has(byI[g].type)) continue;
          through = 30;
        }
        const cost = 1 + through + K * v2[kk] + (pen ? pen[kk] : 0) + (mark && mark[kk] ? 14 : 0);
        const nd = d + DS[n] * cost;
        if (stamp[kk] !== g0 || nd < dist[kk]) {
          stamp[kk] = g0;
          dist[kk] = nd;
          prev[kk] = k;
          const hx = xx < bx0 ? bx0 - xx : xx > bx1 ? xx - bx1 : 0, hy = yy < by0 ? by0 - yy : yy > by1 ? yy - by1 : 0;
          heap.push(kk, nd + Math.hypot(hx, hy));
        }
      }
    }
    if (end < 0) return null;
    const path: number[] = [];
    for (let k = end; k !== -1; k = prev[k]) path.push(k);
    path.reverse();
    void N;
    return { ...this.stats(path, { i: fi }, { i: ti }, mode), cost: dist[end] };
  }

  stats(path: number[], from: { i: number }, to: { i: number }, mode: 0 | 1): Route {
    const { grid, w } = this.tm.d, tm = this.tm;
    // Integrate over TIME: each step's load counts for the seconds spent on it (step length / walking speed there).
    let len = 0, sum = 0, n = 0, peak = 0, sec = 0, tSum = 0, tAll = 0, tHigh = 0;
    for (let j = 0; j < path.length; j++) {
      const k = path[j];
      let step = 1;
      if (j) {
        const a = path[j - 1];
        step = Math.abs((a % w) - (k % w)) + Math.abs(((a / w) | 0) - ((k / w) | 0)) > 1 ? Math.SQRT2 : 1;
        len += step;
      }
      const v = tm.cellSLI[k] >= 0 ? tm.cellSLI[k] : null;
      const dt = (step * tm.cellM) / walkSpeed(v != null ? tm.cellDen[k] : 0);
      sec += j ? dt : 0;
      if (v != null) {
        sum += v;
        n++;
        peak = Math.max(peak, v);
        tSum += v * dt;
        tAll += dt;
        if (v >= 60) tHigh += dt;
      }
    }
    const passedIds = [...new Set(path.map((k) => grid[k]).filter((g) => g !== DOOR && !tm.hallI.has(g) && g !== from.i && g !== to.i))];
    const passed = passedIds.map((g) => tm.byI[g]?.name).filter(Boolean) as string[];
    const cutThrough = passedIds.some((g) => !LAST_RESORT_THROUGH.has(tm.byI[g]?.type ?? "unknown"));
    return { path, m: len * tm.cellM, sec, avg: tAll ? tSum / tAll : 0, avgByDistance: n ? sum / n : 0, peak, highPct: tAll ? (100 * tHigh) / tAll : 0, passed, mode, cutThrough };
  }

  // Calm route within the cap: relax the calm priority until the route is at most +35% (+15 m) longer.
  calmRoute(a: Place, b: Place, K: number, opts: RouteOpts, shortest?: Route | null): Route | null {
    if (K <= 0) return this.route(a, b, 0, { ...opts, useAvoid: opts.useAvoid ?? true });
    const s = shortest !== undefined ? shortest : this.route(a, b, 0, { ...opts, useAvoid: false, avoid: [] });
    let k = K;
    for (let i = 0; i < 6; i++) {
      const r = this.route(a, b, k, { ...opts, useAvoid: true });
      if (!r || !s || r.m <= s.m * (1 + MAX_EXTRA) + MAX_EXTRA_M) return r;
      k /= 2;
    }
    return this.route(a, b, 0, { ...opts, useAvoid: true });
  }

  // From -> (stop) -> To, joining the two legs.
  plan(a: TwinRoom, b: TwinRoom, via: TwinRoom | null, K: number, opts: RouteOpts): Route | null {
    if (via && via !== a && via !== b) {
      const r1 = this.calmRoute(a, via, K, opts), r2 = this.calmRoute(via, b, K, opts);
      if (!r1 || !r2) return null;
      const n = r1.path.length + r2.path.length, t = r1.sec + r2.sec || 1;
      return { path: r1.path.concat(r2.path), m: r1.m + r2.m, sec: r1.sec + r2.sec, avg: (r1.avg * r1.sec + r2.avg * r2.sec) / t, avgByDistance: (r1.avgByDistance * r1.path.length + r2.avgByDistance * r2.path.length) / n, peak: Math.max(r1.peak, r2.peak), highPct: (r1.highPct * r1.sec + r2.highPct * r2.sec) / t, passed: [...r1.passed, ...r2.passed], mode: (r1.mode || r2.mode) as 0 | 1, cutThrough: r1.cutThrough || r2.cutThrough };
    }
    return this.calmRoute(a, b, K, opts);
  }

  // "Other ways to go": discourage cells near routes already found; drop if >65% overlap or > 1.5x + 20 m.
  alternatives(a: TwinRoom, b: TwinRoom, main: Route, K: number, opts: RouteOpts): Route[] {
    const { w, h } = this.tm.d;
    const mark = new Uint8Array(this.tm.N);
    const paint = (p: number[]) => {
      const R = 5;
      for (const k of p) {
        const x = k % w, y = (k / w) | 0;
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && dx * dx + dy * dy <= R * R) mark[yy * w + xx] = 1;
        }
      }
    };
    paint(main.path);
    const alts: Route[] = [];
    for (let i = 0; i < 2; i++) {
      const r = this.route(a, b, K, { ...opts, useAvoid: true, mark });
      if (!r) break;
      let shared = 0;
      for (const k of r.path) if (mark[k]) shared++;
      if (shared / r.path.length > 0.65 || r.m > main.m * 1.5 + 20) break;
      alts.push(r);
      paint(r.path);
    }
    return alts;
  }

  // Is the calm route forced through a hallway the user blocked (the only way)?
  usesBlocked(route: Route, spots: Spot[], period: Period) {
    const blocks = spots.filter((s) => s.kind === "avoid" && (s.period === -1 || s.period === period));
    return route.path.some((k) => {
      const [x, y] = this.kXY(k);
      return blocks.some((s) => this.pxToM(Math.hypot(x - s.x, y - s.y)) < (s.r ?? 7));
    });
  }

  // Block the FULL local width of a hallway (people could squeeze past a dot in a wide hall).
  blockRadiusM(k: number) {
    const { w, h, width, grid } = this.tm.d;
    const x0 = k % w, y0 = (k / w) | 0;
    const R = Math.round(6 / this.tm.cellM);
    let mw = 1;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const kk = y * w + x;
      if (grid[kk] === DOOR || this.tm.hallI.has(grid[kk])) mw = Math.max(mw, width[kk]);
    }
    return Math.max(7, mw * this.tm.cellM * 2.2 + 2);
  }

  // Closest distance (m) from a route to a loud room's doors, for "route changed" reasons.
  minDistTo(path: number[], dist: Uint16Array) {
    let m = 65535;
    for (const k of path) if (dist[k] < m) m = dist[k];
    return m * this.tm.cellM;
  }
}

export type ChangeContext = { prev: { key: string; path: number[]; m: number; highPct: number; period: Period; weights: string; K: number; blocks: number } | null; key: string; period: Period; weights: string; K: number; blocks: number };

/*
  "Route changed" note: names the REAL reason (blocked hallway, a loud room now, time of day, profile, priority
  slider) by checking what actually differs; otherwise says honestly that nothing changed.
*/
export function explainChange(router: Router, tm: TwinModel, now: Route, ctx: ChangeContext, periodLabel: (p: Period) => string): { changed: boolean; diffPct: number; text: string } | null {
  const prev = ctx.prev;
  if (!prev || prev.key !== ctx.key) return null;
  const a = new Set(prev.path);
  let shared = 0;
  for (const k of now.path) if (a.has(k)) shared++;
  const diff = 1 - shared / Math.max(a.size, now.path.length);
  if (diff <= 0.3) return { changed: false, diffPct: Math.round(diff * 100), text: "Same route as before (or only a small shift): it's still the best option for these settings." };
  const reasons: string[] = [];
  if (ctx.blocks !== prev.blocks) reasons.push("goes around the hallway you blocked");
  for (const s of tm.sources) {
    const v = tm.roomVals[s.i];
    if (!v || v.L < 65) continue;
    const d0 = router.minDistTo(prev.path, s.dist), d1 = router.minDistTo(now.path, s.dist);
    if (d1 > d0 + 8 && d0 < 25) reasons.push(`keeps farther from ${tm.byI[s.i].name}, which is loud right now (${Math.round(d0)} m → ${Math.round(d1)} m)`);
  }
  if (!reasons.length && prev.period !== ctx.period) reasons.push(`uses hallways that are calmer at ${periodLabel(ctx.period).toLowerCase()} (conditions shift with the time of day)`);
  if (!reasons.length && prev.weights !== ctx.weights) reasons.push("follows your profile (what bothers you most)");
  if (!reasons.length && prev.K !== ctx.K) reasons.push(ctx.K === 0 ? "takes the quickest way (slider on shortest)" : ctx.K > prev.K ? "puts more weight on calm (priority slider)" : "puts more weight on distance (priority slider)");
  const dm = Math.round(now.m - prev.m);
  const text = `Route changed (${Math.round(diff * 100)}% different, ${dm >= 0 ? "+" : ""}${dm} m). ` + (reasons.length ? `It ${reasons.slice(0, 2).join("; ")}.` : "It found calmer hallways for the current settings.");
  return { changed: true, diffPct: Math.round(diff * 100), text };
}

export { HALLWAY_TYPES };
