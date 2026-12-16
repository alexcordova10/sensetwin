/*
  The building twin's sensory model (port of floorplan_tool/viewer/template.html, with the viewer's guessed
  per-type numbers replaced by the cited ranges in config/rooms.yaml + config/materials.yaml).

  Rooms   echo (RT60, Sabine/Eyring from surfaces + people, x the simulated "diffuse" factor), occupied noise
          (published level for the type + period, +10·log10(RT/RT_typical), clamped ±6 dB), crowding (people/m²).
          500 seeded Monte Carlo draws -> median + 80% range.
  Hallway cells (half-resolution grid) — everything from the viewer is kept:
          - sound leaking out of loud rooms' doors: L_room − 6 − 20·log10(1 + d/6 m), d = walking distance
          - crowding from a foot-traffic simulation (shortest paths between classrooms at passing time,
            classrooms -> cafeteria at lunch; never through rooms; spread across the corridor, ~5 m blur)
          - width: narrow halls more crowded, wide commons more echoey: RT x clamp((w/median)^0.9, 0.6, 2.4)
  Scores  Sensory Load 0-100 = profile-weighted smooth curves (no caps: flat scores make routes never change).
          Routing score per hallway cell: each factor rescaled 0-1 by the building's 5th-95th percentile.
*/
import seedrandom from "seedrandom";
import acoustics from "../../data/acoustics.json";
import * as P from "../physics";

export const PERIODS = ["class", "passing", "lunch"] as const;
export type Period = 0 | 1 | 2;
export const PERIOD_LABEL = ["Class time", "Passing period", "Lunch"] as const;
export type Weights = { noise: number; echo: number; crowding: number };
export const DEFAULT_WEIGHTS: Weights = { noise: 1, echo: 1, crowding: 1 };
export const DOOR = 65535;

export type TwinRoom = { i: number; id: number; name: string; type: string; area_m2: number; perim_m: number; cx: number; cy: number; reachable?: boolean; guessed_door?: boolean; via?: boolean; polygon?: [number, number][] };
export type TwinData = { grid: Uint16Array; disp: Uint16Array; width: Uint8Array; w: number; h: number; f: number; scale: number; rooms: TwinRoom[] };
export type Fixes = {
  panels: number[]; stagger: boolean; lunchSplit: boolean; ceilingTiles?: boolean;
  // "Try it" changes that make things worse (to watch the twin react): rooms made louder / fuller, busier hallways
  louder?: number[]; fuller?: number[]; busyHalls?: boolean;
};
export const NO_FIXES: Fixes = { panels: [], stagger: false, lunchSplit: false, ceilingTiles: false };
// Has anything been changed (a fix or a "Try it" change)?
export const hasChanges = (f?: Fixes) => Boolean(f && (f.panels.length || f.stagger || f.lunchSplit || f.ceilingTiles || f.louder?.length || f.fuller?.length || f.busyHalls));
export type Spot = { id: string; x: number; y: number; kind: "quiet" | "loud" | "locker" | "note" | "avoid"; period: -1 | Period; time?: string; label: string; r?: number };
export type RoomReading = { L?: number; RT?: number }; // user's own phone reading for a room + period
export type CellReading = { x: number; y: number; period: Period; L: number };

type TypeCfg = {
  height_m: [number, number];
  materials: { floor: string; ceiling: string; walls: string };
  people?: Record<string, [number, number]>;
  density_per_m2?: Record<string, [number, number] | string>;
  level_dba: Record<string, { range: [number, number]; source: string; evidence?: string; note?: string }>;
  diffuse_rt_factor?: number;
};
const CFG = acoustics as unknown as { rt_reference_s: number; types: Record<string, TypeCfg>; materials: Record<string, { mid: number; low: number; high: number; source: string; kind?: string }> };
const typeCfg = (t: string): TypeCfg => CFG.types[t] ?? CFG.types.other;
const mat = (m: string) => CFG.materials[m];
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
const NOISY_SOURCES = new Set(["cafeteria", "gym", "gym_small", "mechanical"]);
export const HALLWAY_TYPES = new Set(["hallway", "lobby"]);

// Smooth, uncapped 0-1 curves (viewer constants; assumptions, documented on the About page).
export const curve = {
  noise: (L: number) => 1 / (1 + Math.exp(-(L - 62) / 6)),
  echo: (RT: number) => 1 / (1 + Math.exp(-(RT - 1.0) / 0.4)),
  crowding: (den: number) => 1 - Math.exp(-den / 0.5),
};
export function sli(L: number, RT: number, den: number, w: Weights) {
  const s = w.noise + w.echo + w.crowding || 1;
  return (100 * (w.noise * curve.noise(L) + w.echo * curve.echo(RT) + w.crowding * curve.crowding(den))) / s;
}

export type RoomValues = {
  L: number; RT: number; den: number; occ: number; SLI: number;
  range: { SLI: [number, number]; L: [number, number]; RT: [number, number] };
  sources: { noise: "literature" | "assumption" | "reading"; echo: "simulated" | "reading"; crowding: "assumption" | "simulated" };
  measured: boolean;
};

type Draw = { h: number; aF: number; aC: number; aW: number; person: number; occF: number; lvl: number; diffuse: number; panel: number };

export class TwinModel {
  readonly d: TwinData;
  readonly N: number;
  readonly cellM: number; // metres per grid cell
  readonly byI: TwinRoom[] = [];
  readonly hallI = new Set<number>();
  readonly hallMain: TwinRoom | null;
  readonly medW: number;
  readonly traffic: { passing: Float32Array; lunch: Float32Array; medP: number; medL: number };
  readonly sources: { i: number; group: string; dist: Uint16Array }[];
  private draws = new Map<number, Draw[]>();
  private extraDist = new Map<number, Uint16Array>();
  private rtTypical = new Map<string, number>();
  // per-cell outputs for the current conditions
  cellL: Float32Array; cellRT: Float32Array; cellDen: Float32Array; cellSLI: Float32Array; cellRank: Float32Array;
  // routing score squared per cell (hallway cells: rank²; room cells: (load/100)²), refreshed by compute()
  cellV2: Float64Array;
  readonly walkCell: Uint8Array; // 1 = hallway/lobby/doorway cell
  roomVals: (RoomValues | null)[] = [];

  constructor(d: TwinData) {
    this.d = d;
    this.N = d.w * d.h;
    this.cellM = d.f * Math.sqrt(d.scale);
    for (const r of d.rooms) {
      this.byI[r.i] = r;
      if (HALLWAY_TYPES.has(r.type)) this.hallI.add(r.i);
    }
    this.hallMain = d.rooms.filter((r) => r.type === "hallway").sort((a, b) => b.area_m2 - a.area_m2)[0] ?? d.rooms.find((r) => HALLWAY_TYPES.has(r.type)) ?? null;
    const ws: number[] = [];
    for (let k = 0; k < this.N; k++) if (this.hallI.has(d.grid[k])) ws.push(d.width[k]);
    ws.sort((a, b) => a - b);
    this.medW = ws[ws.length >> 1] || 3;
    this.cellL = new Float32Array(this.N);
    this.cellRT = new Float32Array(this.N);
    this.cellDen = new Float32Array(this.N);
    this.cellSLI = new Float32Array(this.N);
    this.cellRank = new Float32Array(this.N);
    this.cellV2 = new Float64Array(this.N);
    this.walkCell = new Uint8Array(this.N);
    for (let k = 0; k < this.N; k++) this.walkCell[k] = d.grid[k] === DOOR || this.hallI.has(d.grid[k]) ? 1 : 0;
    // compute once per twin: Monte Carlo inputs, typical echo per type, foot traffic, sound-leak distances
    for (const r of d.rooms) this.draws.set(r.i, this.makeDraws(r));
    this.computeTypicalRT();
    this.traffic = this.simulateTraffic();
    this.sources = d.rooms.filter((r) => NOISY_SOURCES.has(r.type)).map((r) => ({ i: r.i, group: r.type === "gym_small" ? "gym" : r.type, dist: this.bfsFrom(r.i) }));
  }

  isWalkCell = (k: number) => {
    const g = this.d.grid[k];
    return g === DOOR || this.hallI.has(g);
  };

  // ---------- rooms ----------
  private makeDraws(r: TwinRoom): Draw[] {
    const t = typeCfg(r.type);
    const rng = seedrandom(`sensetwin:${r.id}:${r.type}`);
    const U = (lo: number, hi: number) => lo + (hi - lo) * rng();
    const out: Draw[] = [];
    for (let n = 0; n < 500; n++) {
      const f = mat(t.materials.floor), c = mat(t.materials.ceiling), w = mat(t.materials.walls), pr = mat("person_seated_m2"), pn = mat("acoustic_wall_panel");
      out.push({
        h: U(...t.height_m), aF: U(f.low, f.high), aC: U(c.low, c.high), aW: U(w.low, w.high), person: U(pr.low, pr.high),
        occF: rng(), lvl: rng(), diffuse: U(1, t.diffuse_rt_factor ?? 1), panel: U(pn.low, pn.high),
      });
    }
    return out;
  }

  private occupants(r: TwinRoom, p: Period, u: number): number {
    const t = typeCfg(r.type);
    const key = PERIODS[p];
    if (t.people?.[key]) return t.people[key][0] + (t.people[key][1] - t.people[key][0]) * u;
    const dens = t.density_per_m2?.[key];
    if (Array.isArray(dens)) return (dens[0] + (dens[1] - dens[0]) * u) * r.area_m2;
    return 0;
  }

  // One evaluation of a room's physics for one Monte Carlo draw (or the middle values).
  private evalRoom(r: TwinRoom, p: Period, dr: Draw, fixes: Fixes): { L: number; RT: number; den: number; occ: number } {
    const t = typeCfg(r.type);
    const A = r.area_m2;
    const s = P.shoeboxSurfaces(A, dr.h, r.perim_m > 0 ? r.perim_m : undefined);
    let occ = this.occupants(r, p, dr.occF);
    let dL = 0;
    if (fixes.lunchSplit && r.type === "cafeteria" && p === 2) {
      occ *= 0.5;
      dL -= 3;
    }
    if (fixes.stagger && HALLWAY_TYPES.has(r.type) && p === 1) {
      occ *= 0.6;
      dL -= 2;
    }
    // Try it: twice the people (about +3 dB: doubling the talkers doubles the sound energy), or a louder activity
    if (fixes.fuller?.includes(r.i)) {
      occ *= 2;
      dL += 3;
    }
    if (fixes.louder?.includes(r.i)) dL += 10;
    if (fixes.busyHalls && HALLWAY_TYPES.has(r.type)) {
      occ *= 1.5;
      dL += 2;
    }
    const extra = fixes.panels.includes(r.i) ? 0.25 * A * dr.panel : 0; // wall panels ≈ 25% of floor area
    // better ceiling tiles in classrooms/labs: ceiling absorption at the top of the acoustic-tile range
    const aC = fixes.ceilingTiles && (r.type === "classroom" || r.type === "lab") ? Math.max(dr.aC, mat(t.materials.ceiling).high) : dr.aC;
    const Aabs = P.absorption(s, dr.aF, aC, dr.aW, occ, dr.person, extra);
    const RT = P.rt60(A * dr.h, s, Math.max(Aabs, 1)) * dr.diffuse;
    const lv = t.level_dba[PERIODS[p]].range;
    const L = P.occupiedLevel(lv[0] + (lv[1] - lv[0]) * dr.lvl, RT, this.rtTypical.get(r.type) ?? CFG.rt_reference_s) + dL;
    return { L, RT, den: occ / Math.max(A, 1), occ };
  }

  private middleDraw(r: TwinRoom): Draw {
    const t = typeCfg(r.type);
    return {
      h: mid(t.height_m), aF: mat(t.materials.floor).mid, aC: mat(t.materials.ceiling).mid, aW: mat(t.materials.walls).mid,
      person: mat("person_seated_m2").mid, occF: 0.5, lvl: 0.5, diffuse: (1 + (t.diffuse_rt_factor ?? 1)) / 2, panel: mat("acoustic_wall_panel").mid,
    };
  }

  // Typical echo for each room type in THIS building (median-size room of the type, middle values). The level
  // adjustment then only reflects how this room differs from a typical room of its type (and fixes).
  private computeTypicalRT() {
    const byType = new Map<string, TwinRoom[]>();
    for (const r of this.d.rooms) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
    for (const [t, rs] of byType) {
      const sorted = [...rs].sort((a, b) => a.area_m2 - b.area_m2);
      const r = sorted[sorted.length >> 1];
      const dr = this.middleDraw(r);
      const s = P.shoeboxSurfaces(r.area_m2, dr.h, r.perim_m > 0 ? r.perim_m : undefined);
      const A = P.absorption(s, dr.aF, dr.aC, dr.aW, this.occupants(r, 0, 0.5), dr.person);
      this.rtTypical.set(t, P.rt60(r.area_m2 * dr.h, s, Math.max(A, 1)) * dr.diffuse);
    }
  }

  roomValues(r: TwinRoom, p: Period, w: Weights, fixes: Fixes, reading?: RoomReading): RoomValues | null {
    if (r.type === "outdoor" || r.type === "unknown") return null;
    const m = this.evalRoom(r, p, this.middleDraw(r), fixes);
    const sl: number[] = [], Ls: number[] = [], RTs: number[] = [];
    for (const dr of this.draws.get(r.i)!) {
      const v = this.evalRoom(r, p, dr, fixes);
      sl.push(sli(v.L, v.RT, v.den, w));
      Ls.push(v.L);
      RTs.push(v.RT);
    }
    let { L, RT } = m;
    const measured = Boolean(reading && (reading.L != null || reading.RT != null));
    if (reading?.L != null) L = reading.L;
    if (reading?.RT != null) RT = reading.RT;
    const pct = (a: number[], q: number) => {
      const s = [...a].sort((x, y) => x - y);
      return s[Math.min(s.length - 1, Math.floor(q * s.length))];
    };
    const lvl = typeCfg(r.type).level_dba[PERIODS[p]];
    return {
      L, RT, den: m.den, occ: m.occ, SLI: sli(L, RT, m.den, w),
      range: measured ? { SLI: [sli(L, RT, m.den, w) - 5, sli(L, RT, m.den, w) + 5], L: [L - 3, L + 3], RT: [RT * 0.85, RT * 1.15] } : { SLI: [pct(sl, 0.1), pct(sl, 0.9)], L: [pct(Ls, 0.1), pct(Ls, 0.9)], RT: [pct(RTs, 0.1), pct(RTs, 0.9)] },
      sources: { noise: reading?.L != null ? "reading" : lvl.source === "literature" ? "literature" : "assumption", echo: reading?.RT != null ? "reading" : "simulated", crowding: HALLWAY_TYPES.has(r.type) ? "simulated" : "assumption" },
      measured,
    };
  }

  // ---------- foot traffic (compute once per twin) ----------
  private bfsTree(seed: number): Int32Array {
    // students walk through hallways/doorways only; they can enter a room but not walk out the other side
    const { grid, w, h } = this.d;
    const origin = grid[seed];
    const par = new Int32Array(this.N).fill(-2), q = new Int32Array(this.N);
    let hd = 0, tl = 0;
    par[seed] = -1;
    q[tl++] = seed;
    while (hd < tl) {
      const k = q[hd++], x = k % w, y = (k / w) | 0, gk = grid[k];
      const open = gk === DOOR || this.hallI.has(gk);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const kk = yy * w + xx, g = grid[kk];
        if (par[kk] !== -2 || g === 0) continue;
        if (!open && gk !== origin && g !== gk) continue;
        par[kk] = k;
        q[tl++] = kk;
      }
    }
    return par;
  }

  private simulateTraffic() {
    const { grid, w, h, f } = this.d, N = this.N;
    const rep = new Map<number, number>(), best = new Map<number, number>();
    for (let k = 0; k < N; k++) {
      const g = grid[k];
      if (!g || g === DOOR) continue;
      const r = this.byI[g];
      if (!r) continue;
      const dd = ((k % w) + 0.5) * f - r.cx, ee = (((k / w) | 0) + 0.5) * f - r.cy, d = dd * dd + ee * ee;
      if (!best.has(g) || d < best.get(g)!) best.set(g, d), rep.set(g, k);
    }
    const rooms = this.d.rooms.filter((r) => r.reachable && rep.has(r.i) && ["classroom", "lab", "library", "office"].includes(r.type) && r.area_m2 > 40);
    const passing = new Float32Array(N), lunch = new Float32Array(N);
    rooms.forEach((o, idx) => {
      if (idx % 2) return;
      const par = this.bfsTree(rep.get(o.i)!);
      for (const dst of rooms) {
        if (dst === o) continue;
        for (let k = rep.get(dst.i)!; k >= 0; k = par[k]) passing[k] += 1;
      }
    });
    const caf = this.d.rooms.find((r) => r.type === "cafeteria" && rep.has(r.i));
    if (caf) {
      const par = this.bfsTree(rep.get(caf.i)!);
      for (const o of rooms) for (let k = rep.get(o.i)!; k >= 0; k = par[k]) lunch[k] += 1;
    }
    // spread each path's crowd across the corridor width (paths are 1 cell wide; people aren't): ~5 m box blur
    const mask = new Float32Array(N);
    for (let k = 0; k < N; k++) mask[k] = this.isWalkCell(k) ? 1 : 0;
    const R = Math.max(4, Math.round(5 / this.cellM));
    const mb = boxBlur(mask, w, h, R);
    for (const a of [passing, lunch]) {
      const m = new Float32Array(N);
      for (let k = 0; k < N; k++) m[k] = a[k] * mask[k];
      const bb = boxBlur(m, w, h, R);
      for (let k = 0; k < N; k++) a[k] = mask[k] ? (bb[k] / Math.max(mb[k], 1)) * R : a[k];
    }
    const med = (a: Float32Array) => {
      const v: number[] = [];
      for (let k = 0; k < N; k++) if (this.isWalkCell(k) && a[k] > 0) v.push(a[k]);
      v.sort((x, y) => x - y);
      return v[v.length >> 1] || 1;
    };
    return { passing, lunch, medP: med(passing), medL: med(lunch) };
  }

  // Walking distance (cells) along hallways from a room's doors, for sound leaking out of it.
  bfsFrom(ri: number): Uint16Array {
    const { grid, disp, w, h } = this.d;
    const dist = new Uint16Array(this.N).fill(65535), q = new Int32Array(this.N);
    let hd = 0, tl = 0;
    const visit = (k: number, d: number) => {
      const x = k % w, y = (k / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const kk = yy * w + xx, g = grid[kk];
        if ((g === DOOR || this.hallI.has(g)) && dist[kk] === 65535) {
          dist[kk] = d;
          q[tl++] = kk;
        }
      }
    };
    for (let k = 0; k < this.N; k++) if (disp[k] === ri) visit(k, 0);
    while (hd < tl) {
      const k = q[hd++];
      visit(k, dist[k] + 1);
    }
    return dist;
  }

  // ---------- the whole building for given conditions ----------
  compute(p: Period, w: Weights, fixes: Fixes = NO_FIXES, readings: Record<string, RoomReading> = {}, cellReadings: CellReading[] = []) {
    const { grid, width, f } = this.d;
    for (const r of this.d.rooms) this.roomVals[r.i] = this.roomValues(r, p, w, fixes, readings[`${r.id}_${p}`]);
    const src: { d: Uint16Array; L: number; crowd: boolean }[] = [];
    // rooms made louder in "Try it" leak into the hallways too (their walking distances are found once, then kept)
    const extraSrc = (fixes.louder ?? []).filter((i) => this.byI[i] && !HALLWAY_TYPES.has(this.byI[i].type) && !this.sources.some((s) => s.i === i));
    for (const i of extraSrc) if (!this.extraDist.has(i)) this.extraDist.set(i, this.bfsFrom(i));
    for (const s of [...this.sources, ...extraSrc.map((i) => ({ i, group: "louder", dist: this.extraDist.get(i)! }))]) {
      const v = this.roomVals[s.i];
      if (v && v.L >= 60) src.push({ d: s.dist, L: v.L, crowd: (s.group === "cafeteria" && p === 2) || (s.group === "gym" && p === 1) });
    }
    const tr = p === 2 ? this.traffic.lunch : this.traffic.passing;
    const trMed = p === 2 ? this.traffic.medL : this.traffic.medP;
    const pxM = Math.sqrt(this.d.scale);
    for (let k = 0; k < this.N; k++) {
      const g = grid[k];
      if (!(g === DOOR || this.hallI.has(g))) {
        this.cellSLI[k] = -1;
        continue;
      }
      const hr = g === DOOR ? this.hallMain : this.byI[g];
      const hv = hr ? this.roomVals[hr.i] : null;
      if (!hv) {
        this.cellSLI[k] = -1;
        continue;
      }
      let e = Math.pow(10, hv.L / 10);
      let crowdAdd = 0;
      for (const s of src) {
        const dc = s.d[k];
        if (dc < 65535) {
          const dm = dc * this.cellM;
          e += Math.pow(10, P.doorLeak(s.L, dm) / 10); // sound leaking out of open doors
          if (s.crowd) crowdAdd += 0.7 * Math.exp(-dm / 12); // lines outside the cafeteria at lunch, gyms at passing
        }
      }
      let L = 10 * Math.log10(e);
      if (cellReadings.length) {
        const x = ((k % this.d.w) + 0.5) * f, y = (((k / this.d.w) | 0) + 0.5) * f;
        for (const m of cellReadings) {
          if (m.period !== p) continue;
          const dm = Math.hypot(x - m.x, y - m.y) * pxM;
          if (dm < 10) {
            const wgt = 1 - dm / 10; // your reading blends in within 10 m
            L = L * (1 - wgt) + m.L * wgt;
          }
        }
      }
      const wcell = Math.max(width[k], 1);
      const tf = Math.pow(clamp(tr[k] / trMed, 0.15, 5), 0.85);
      const den = hv.den * tf * clamp(this.medW / wcell, 0.7, 1.8) + crowdAdd * 0.5;
      const RT = hv.RT * clamp(Math.pow(wcell / this.medW, 0.9), 0.6, 2.4);
      this.cellL[k] = L;
      this.cellDen[k] = den;
      this.cellRT[k] = RT;
      this.cellSLI[k] = sli(L, RT, den, w);
    }
    // Routing score: each factor rescaled 0-1 against the building now (5th-95th percentile), then profile-weighted.
    // (Not ranks: ranking with ties broken by array order faked route changes.)
    const idx: number[] = [];
    for (let k = 0; k < this.N; k++) if (this.cellSLI[k] >= 0) idx.push(k);
    const scale = (arr: Float32Array) => {
      const v = idx.map((k) => arr[k]).sort((a, b) => a - b);
      const lo = v[Math.floor(v.length * 0.05)] ?? 0, hi = v[Math.floor(v.length * 0.95)] ?? 1;
      const span = Math.max(hi - lo, 1e-6);
      return (k: number) => clamp((arr[k] - lo) / span);
    };
    const sN = scale(this.cellL), sE = scale(this.cellRT), sC = scale(this.cellDen), ws = w.noise + w.echo + w.crowding || 1;
    this.cellRank.fill(0);
    for (const k of idx) this.cellRank[k] = (w.noise * sN(k) + w.echo * sE(k) + w.crowding * sC(k)) / ws;
    for (let k = 0; k < this.N; k++) {
      const v = this.cellSLI[k] >= 0 ? this.cellRank[k] : (this.roomVals[grid[k]]?.SLI ?? 30) / 100;
      this.cellV2[k] = v * v;
    }
  }

  // Building score for the Fix planner: average Sensory Load over estimated rooms and hallway spots, averaged over
  // class time, passing period and lunch. (A fix's benefit = how many points it lowers this.)
  buildingScore(w: Weights, fixes: Fixes, readings: Record<string, RoomReading> = {}, cellReadings: CellReading[] = []): { score: number; perPeriod: number[] } {
    const per: number[] = [];
    for (const p of [0, 1, 2] as Period[]) {
      this.compute(p, w, fixes, readings, cellReadings);
      per.push(this.currentLoad());
    }
    return { score: per.reduce((a, b) => a + b, 0) / 3, perPeriod: per };
  }

  // Average Sensory Load for the conditions of the last compute(): rooms and hallway spots count half each.
  currentLoad(): number {
    let sR = 0, nR = 0, sC = 0, nC = 0;
    for (const r of this.d.rooms) {
      const v = this.roomVals[r.i];
      if (v && !HALLWAY_TYPES.has(r.type)) (sR += v.SLI), nR++;
    }
    for (let k = 0; k < this.N; k++) if (this.cellSLI[k] >= 0) (sC += this.cellSLI[k]), nC++;
    return ((nR ? sR / nR : 0) + (nC ? sC / nC : 0)) / (nR && nC ? 2 : 1);
  }

  // Quiet spots: lowest-load reachable rooms where a student could reasonably go.
  quietRooms(n = 3) {
    return this.d.rooms
      .filter((r) => r.reachable && ["classroom", "lab", "office", "other", "library"].includes(r.type) && this.roomVals[r.i])
      .sort((a, b) => this.roomVals[a.i]!.SLI - this.roomVals[b.i]!.SLI)
      .slice(0, n);
  }
}

// Separable box blur with radius r (sum over a (2r+1) window), for spreading foot traffic across corridors.
export function boxBlur(a: Float32Array, W: number, H: number, r: number): Float32Array {
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let acc = 0;
    const o = y * W;
    for (let x = -r; x < W; x++) {
      if (x + r < W) acc += a[o + x + r];
      if (x - r - 1 >= 0) acc -= a[o + x - r - 1];
      if (x >= 0) tmp[o + x] = acc;
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y < H; y++) {
      if (y + r < H) acc += tmp[(y + r) * W + x];
      if (y - r - 1 >= 0) acc -= tmp[(y - r - 1) * W + x];
      if (y >= 0) out[y * W + x] = acc;
    }
  }
  return out;
}
