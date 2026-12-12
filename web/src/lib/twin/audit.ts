/*
  Routing audit (spec section 14). Runs on the synthetic plan in CI and on our real twin locally
  (npm run audit:private). Checks, over a deterministic sample of room-to-room trips:
    - 100% of trips use hallways only (0 cut-throughs, 0 failures); last-resort library/office trips are counted
    - median shortest / straight-line distance <= 1.5
    - no calm route over the cap (+35% and +15 m)
    - blocking the middle of a calm route changes it (or the app says it's the only way)
    - at least one trip changes between passing period and class time
*/
import seedrandom from "seedrandom";
import { DEFAULT_WEIGHTS, type Period, type Spot, type TwinModel, type TwinRoom } from "./model";
import { MAX_EXTRA, MAX_EXTRA_M, Router, type Route } from "./routing";

export type AuditResult = {
  rooms: number; trips: number; hallwayOnly: number; lastResort: number; cutThroughs: number; failures: number;
  medianDetour: number; over2x: number; calmOverCap: number; blockTests: number; blockChanged: number; blockOnlyWay: number;
  periodChanged: number; periodPairsTested: number; msPerRoute: number; blockRadiiM?: number[];
};

const overlap = (a: number[], b: number[]) => {
  const s = new Set(a);
  let n = 0;
  for (const k of b) if (s.has(k)) n++;
  return n / Math.max(a.length, b.length);
};

export function runAudit(tm: TwinModel, opts: { maxTrips?: number; K?: number; seed?: string } = {}): AuditResult {
  const router = new Router(tm);
  const K = opts.K ?? 12;
  const rooms = tm.d.rooms.filter((r) => r.reachable && !["hallway", "lobby"].includes(r.type));
  const rng = seedrandom(opts.seed ?? "audit");
  const pairs: [TwinRoom, TwinRoom][] = [];
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) pairs.push([rooms[i], rooms[j]]);
  // deterministic shuffle, then take a sample
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  const sample = pairs.slice(0, opts.maxTrips ?? 1200);
  const pxM = Math.sqrt(tm.d.scale);
  const base = { spots: [] as Spot[], avoid: [] as never[] };

  tm.compute(1, DEFAULT_WEIGHTS);
  let hallwayOnly = 0, lastResort = 0, cut = 0, fail = 0, overCap = 0, over2x = 0;
  const detours: number[] = [];
  const calmRoutes = new Map<string, Route>();
  const t0 = performance.now();
  let routesRun = 0;
  for (const [a, b] of sample) {
    const short = router.route(a, b, 0, { ...base, period: 1, useAvoid: false });
    const calm = router.calmRoute(a, b, K, { ...base, period: 1 });
    routesRun += 2;
    if (!short || !calm) {
      fail++;
      continue;
    }
    if (short.cutThrough || calm.cutThrough) cut++;
    else if (short.mode === 1 || calm.mode === 1) lastResort++;
    else hallwayOnly++;
    const straight = Math.hypot(a.cx - b.cx, a.cy - b.cy) * pxM;
    if (straight > 5) {
      const ratio = short.m / straight;
      detours.push(ratio);
      if (ratio > 2) over2x++;
    }
    if (calm.m > short.m * (1 + MAX_EXTRA) + MAX_EXTRA_M + 1e-6) overCap++;
    calmRoutes.set(`${a.i}-${b.i}`, calm);
  }
  const msPerRoute = (performance.now() - t0) / Math.max(routesRun, 1);
  detours.sort((x, y) => x - y);

  // Blocking: block the middle of the calm route for up to 20 medium-length trips (40-250 m), spread over the sample.
  const medium = [...calmRoutes.entries()].filter(([, r]) => r.m >= 40 && r.m <= 250);
  const step = Math.max(1, Math.floor(medium.length / 20));
  const longest = medium.filter((_, i) => i % step === 0).slice(0, 20);
  const radii: number[] = [];
  let blockChanged = 0, blockOnly = 0;
  for (const [key, calm] of longest) {
    const [ai, bi] = key.split("-").map(Number);
    const a = tm.byI[ai], b = tm.byI[bi];
    const mid = calm.path.find((k, idx) => idx >= calm.path.length / 2 && tm.isWalkCell(k)) ?? calm.path[calm.path.length >> 1];
    const { w, f } = tm.d;
    const spot: Spot = { id: "block", x: ((mid % w) + 0.5) * f, y: (((mid / w) | 0) + 0.5) * f, kind: "avoid", period: -1, label: "block", r: router.blockRadiusM(mid) };
    radii.push(Math.round(spot.r!));
    const r2 = router.calmRoute(a, b, K, { spots: [spot], avoid: [], period: 1 });
    if (r2 && overlap(calm.path, r2.path) < 0.7 && !router.usesBlocked(r2, [spot], 1)) blockChanged++;
    else if (r2 && router.usesBlocked(r2, [spot], 1)) blockOnly++;
  }

  // Time of day: does any trip change between passing period and class time?
  const test = sample.slice(0, 150);
  const at = (p: Period) => {
    tm.compute(p, DEFAULT_WEIGHTS);
    return test.map(([a, b]) => router.calmRoute(a, b, K, { ...base, period: p }));
  };
  const rp = at(1), rc = at(0);
  let periodChanged = 0;
  rp.forEach((r, i) => {
    const c = rc[i];
    if (r && c && overlap(r.path, c.path) < 0.7) periodChanged++;
  });
  tm.compute(1, DEFAULT_WEIGHTS);

  return {
    rooms: rooms.length, trips: sample.length, hallwayOnly, lastResort, cutThroughs: cut, failures: fail,
    medianDetour: detours.length ? Number(detours[detours.length >> 1].toFixed(2)) : 0, over2x, calmOverCap: overCap,
    blockTests: longest.length, blockChanged, blockOnlyWay: blockOnly, periodChanged, periodPairsTested: test.length,
    msPerRoute: Number(msPerRoute.toFixed(1)), blockRadiiM: radii,
  };
}
