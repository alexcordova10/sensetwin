/*
  Lining up floors for the stacked 3D view. Each floor plan was scanned on its own, so the same spot can sit at
  different pixel positions on each page. We find a shift (in metres) for every floor so it sits right above the
  floor below, using, in order:
    1. staircases / elevators marked with the same name on both floors (the most reliable: they really line up);
    2. rooms with the same room number ending, like 101 under 201 and 114 under 214;
    3. otherwise, the middle of each floor's outline.
  A placement the user set by hand (moved / turned in the 3D view, saved with the floor) always wins.
  Matches are combined robustly: we keep the shift most matches agree on (within 4 m) and average those, so one
  odd room (a 1xx number that isn't really under its 2xx twin) can't drag the floor sideways.
  Only shifts, no turning or stretching (each floor's own scale is already in metres).
*/

export type AlignFloor = {
  id: string;
  mpp: number; // metres per plan pixel
  rooms: { name: string; cx: number; cy: number; polygon?: [number, number][] }[];
  connectors?: { name: string; kind: string; x: number; y: number }[];
  place?: { ox: number; oz: number; rot: number } | null; // set by hand
};
export type AlignMethod = "manual" | "stairs" | "rooms" | "outline";
// rot = degrees the floor is turned (clockwise seen from above), around the middle of its outline
export type Alignment = { ox: number; oz: number; rot: number; method: AlignMethod; matches: number };

// Room number -> its ending (last two digits), e.g. "Room 214" -> "14", "B-101" -> "01". Ignores "#12"-style ids.
export function roomEnding(name: string): string | null {
  const m = name.match(/(?<![#\d])\d?(\d)(\d{2})(?!\d)/);
  return m ? m[2] : null;
}

// Middle of a floor's outline, in metres.
function outlineCenter(f: AlignFloor): [number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of f.rooms)
    for (const [x, y] of r.polygon ?? [[r.cx, r.cy] as [number, number]]) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  if (!Number.isFinite(x0)) return [0, 0];
  return [((x0 + x1) / 2) * f.mpp, ((y0 + y1) / 2) * f.mpp];
}

// The shift most pairs agree on: for each candidate, count pairs within `tol` metres; average the winners.
function consensus(d: [number, number][], minAgree = 1, tol = 4): [number, number] | null {
  if (!d.length) return null;
  let best: [number, number][] = [];
  for (const c of d) {
    const ok = d.filter((e) => Math.hypot(e[0] - c[0], e[1] - c[1]) <= tol);
    if (ok.length > best.length) best = ok;
  }
  if (best.length < minAgree) return null;
  return [best.reduce((s, e) => s + e[0], 0) / best.length, best.reduce((s, e) => s + e[1], 0) / best.length];
}

// Pairs of matching points (metres) between floor a and floor b, by staircase name and by room-number ending.
function pairs(a: AlignFloor, b: AlignFloor) {
  const stairs: [number, number][] = [];
  for (const ca of a.connectors ?? []) {
    const cb = (b.connectors ?? []).find((x) => x.name.trim().toLowerCase() === ca.name.trim().toLowerCase() && x.kind === ca.kind);
    if (cb) stairs.push([ca.x * a.mpp - cb.x * b.mpp, ca.y * a.mpp - cb.y * b.mpp]);
  }
  // room endings that appear exactly once on each floor
  const once = (f: AlignFloor) => {
    const m = new Map<string, AlignFloor["rooms"][number] | null>();
    for (const r of f.rooms) {
      const e = roomEnding(r.name);
      if (e) m.set(e, m.has(e) ? null : r);
    }
    return m;
  };
  const ea = once(a), eb = once(b), rooms: [number, number][] = [];
  for (const [e, ra] of ea) {
    const rb = eb.get(e);
    if (ra && rb) rooms.push([ra.cx * a.mpp - rb.cx * b.mpp, ra.cy * a.mpp - rb.cy * b.mpp]);
  }
  return { stairs, rooms };
}

/*
  Offsets for every floor, bottom floor first. A floor's plan point (x, y) is drawn at (x·mpp − ox, y·mpp − oz).
  The bottom floor is centred on its outline; each floor above is matched to the one right below it (stairs, then
  room numbers, then outline centres), or, if that gives nothing, to the bottom floor.
*/
export { outlineCenter };
export function alignFloors(floors: AlignFloor[]): Alignment[] {
  if (!floors.length) return [];
  const [cx0, cz0] = outlineCenter(floors[0]);
  const manual = (f: AlignFloor): Alignment | null => (f.place ? { ...f.place, method: "manual", matches: 0 } : null);
  const out: Alignment[] = [manual(floors[0]) ?? { ox: cx0, oz: cz0, rot: 0, method: "outline", matches: 0 }];
  for (let i = 1; i < floors.length; i++) {
    const b = floors[i];
    let done: Alignment | null = manual(b);
    if (!done)
    for (const j of [i - 1, ...(i - 1 > 0 ? [0] : [])]) {
      const a = floors[j], A = out[j];
      const p = pairs(a, b);
      // shift d = (a point in a, metres) − (same point in b, metres); b's offset = a's offset − d
      const ds = p.stairs.length ? consensus(p.stairs) : null;
      const dr = consensus(p.rooms, 2); // at least two rooms must agree
      const d = ds ?? dr;
      if (d) {
        done = { ox: A.ox - d[0], oz: A.oz - d[1], rot: A.rot, method: ds ? "stairs" : "rooms", matches: ds ? p.stairs.length : p.rooms.length };
        break;
      }
    }
    if (!done) {
      const [cx, cz] = outlineCenter(b);
      done = { ox: cx, oz: cz, rot: 0, method: "outline", matches: 0 };
    }
    out.push(done);
  }
  return out;
}
