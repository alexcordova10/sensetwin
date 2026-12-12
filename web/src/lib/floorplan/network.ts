/*
  Step 4: doorways + walking network + routing grid (port of floorplan_tool/network.py).

  Why doorways are inferred: evacuation maps draw doors as swing arcs, not gaps, so every room looks sealed.
  Each room gets the shortest connection to the hallway network that crosses only walls/unlabeled pixels and
  NEVER another room (routes must never cut through classrooms, labs, gyms...).
  Passes (same as the reference):
    1. each room -> nearest hallway piece (within 2x the normal door length)
    2. the HALLWAY network itself is joined into one piece, hallway-to-hallway (never through rooms)
    3. rooms still without a door: search ~6x farther across drawn-over pixels (lockers, stairs) -> "doorway guessed"
    4. staff rooms that open only into the library / a staff office may attach to it (last resort, with a note)
  Then: routing grid at half resolution with ANY-pooling (thin links survive), and a "reachable" flag that follows
  the routing rule exactly.
*/
import { MinHeap } from "../heap";
import { withMats, type CV } from "./cvutil";
import { closeMorph, distanceToZero } from "./segment";
import { dilateCross, findObjects, label, uniqueLabels, type BBox, type Labels, type Mask } from "./grid";
import type { LabelMap } from "./segment";

export const NONWALK = new Set(["outdoor", "mechanical", "unknown", "storage"]);
export const HALL = new Set(["hallway", "lobby"]);
const VIA_TYPES = new Set(["library", "office", "other"]);

export type Room = {
  id: number; i: number; name: string; type: string; polygon: [number, number][]; labeled: boolean;
  area_m2: number; perim_m: number; cx: number; cy: number; reachable?: boolean; guessed_door?: boolean; via?: boolean;
};

export type Network = {
  rooms: Room[];
  doors: { x: number; y: number; room: number; pass: 1 | 2 | 3 | 4 | 5 }[];
  grid: Uint16Array; // per half-res cell: room index i (1..), 65535 = doorway/bridge cell, 0 = not walkable
  disp: Uint16Array; // room index under each half-res cell (for display)
  width: Uint8Array; // distance (cells) to the nearest non-walkable cell: hallway width
  w: number; h: number; f: number; scale: number;
  stats: { bridged_px: number; long_doors: string[]; spaces: number; labeled: number; doors: number; walkable: number; connected: number; unconnected: string[]; via_rooms: string[] };
};

// Python round(x, 1) (half to even) for reporting parity.
const round1 = (x: number) => {
  const v = x * 10, r = Math.round(v);
  return (Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r) / 10;
};

export function buildNetwork(cv: CV, lab: Labels, W: number, H: number, labels: LabelMap, m2PerPx: number, opts: { gridFactor?: number; bridgePx?: number; extraDoors?: [[number, number], [number, number]][]; prof?: Record<string, number> } = {}): Network {
  const f = opts.gridFactor ?? 2;
  // optional profiling: time spent per phase (ms), for speed work
  let tp = performance.now();
  const lap = (k: string) => {
    if (opts.prof) opts.prof[k] = (opts.prof[k] ?? 0) + Math.round(performance.now() - tp);
    tp = performance.now();
  };
  const objs = findObjects(lab, W, H);
  const rooms: Room[] = [];
  const idx = new Map<number, number>();
  const ids = uniqueLabels(lab);

  // ---- rooms: outline, area, perimeter, centroid (per bounding box, never full-image) ----
  for (const rid of ids) {
    const info = labels[String(rid)] ?? { name: `Space #${rid}`, type: "unknown", labeled: false };
    const sl = objs[rid - 1]!;
    const w = sl.x1 - sl.x0, h = sl.y1 - sl.y0;
    let a = 0, sx = 0, sy = 0;
    const m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (lab[(sl.y0 + y) * W + sl.x0 + x] === rid) {
        m[y * w + x] = 1;
        a++;
        sx += sl.x0 + x;
        sy += sl.y0 + y;
      }
    }
    if (a < 50) continue;
    const { poly, perim } = outline(cv, m, w, h, sl, Math.max(1.5, W / 800));
    idx.set(rid, rooms.length + 1);
    rooms.push({ id: rid, i: rooms.length + 1, name: info.name, type: info.type, polygon: poly, labeled: Boolean(info.labeled), area_m2: round1(a * m2PerPx), perim_m: round1(perim * Math.sqrt(m2PerPx)), cx: sx / a, cy: sy / a });
  }
  lap("rooms + outlines");
  const lut = new Uint16Array(Math.max(...ids, 0) + 1);
  for (const [rid, i] of idx) lut[rid] = i;

  const typeOf = new Map(rooms.map((r) => [r.id, r.type]));
  const walkIds = rooms.filter((r) => !NONWALK.has(r.type)).map((r) => r.id);
  const hallIds = new Set(rooms.filter((r) => HALL.has(r.type)).map((r) => r.id));
  if (!hallIds.size) throw new Error("No hallway found. Label at least one hallway before building the network.");
  const areaOf = new Map<number, number>();
  for (let i = 0; i < lab.length; i++) if (lab[i]) areaOf.set(lab[i], (areaOf.get(lab[i]) ?? 0) + 1);
  const seed = [...hallIds].reduce((a, b) => ((areaOf.get(b) ?? 0) > (areaOf.get(a) ?? 0) ? b : a));
  const maxd = W / 77;
  const remaining = new Set(walkIds.filter((r) => !hallIds.has(r)));
  const doors: Network["doors"] = [];
  const roomsPx = new Uint8Array(W * H); // pixels of non-hallway spaces: never crossed by a door path
  const hall0 = new Uint8Array(W * H);
  for (let i = 0; i < lab.length; i++) {
    if (lab[i] && !hallIds.has(lab[i])) roomsPx[i] = 1;
    if (hallIds.has(lab[i])) hall0[i] = 1;
  }
  const doorW = Math.max(1, Math.trunc(W / 800));
  // Exact pixel footprint of cv2.circle(radius=doorW, filled), drawn once with OpenCV itself.
  const foot: [number, number][] = withMats((t) => {
    const s = 2 * doorW + 1;
    const m = t(cv.Mat.zeros(s, s, cv.CV_8UC1));
    cv.circle(m, new cv.Point(doorW, doorW), doorW, new cv.Scalar(1), -1);
    const out: [number, number][] = [];
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (m.data[y * s + x]) out.push([x - doorW, y - doorW]);
    return out;
  });

  // Doors drawn ACROSS hallways (fire doors) are thin lines that cut a hallway: bridge them by closing the hallway mask.
  const kc = opts.bridgePx ?? Math.max(7, (Math.round(W / 110) | 1));
  const closed = closeMorph(cv, hall0, W, H, kc);
  const net = new Uint8Array(W * H);
  let bridged = 0;
  for (let i = 0; i < net.length; i++) {
    const bridge = closed[i] && !hall0[i] && lab[i] === 0 ? 1 : 0;
    bridged += bridge;
    net[i] = hall0[i] | bridge;
  }

  // pixels newly added to the network by the last successful link() (for incremental component updates)
  let lastAdded: number[] = [];
  // --- link(): shortest door path from a set of pixels to a target, inside a window around the source ---
  const link = (from: PixelSet, target: (i: number) => boolean, limit: number, pass: 1 | 2 | 3 | 4 | 5, roomId: number): boolean => {
    const pad = Math.trunc(limit) + 2;
    const b: BBox = { x0: Math.max(0, from.box.x0 - pad), y0: Math.max(0, from.box.y0 - pad), x1: Math.min(W, from.box.x1 + pad), y1: Math.min(H, from.box.y1 + pad) };
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const subFrom = new Uint8Array(w * h), subT = new Uint8Array(w * h);
    let anyT = false;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gi = (b.y0 + y) * W + b.x0 + x;
      if (from.has(gi)) subFrom[y * w + x] = 1;
      if (target(gi)) (subT[y * w + x] = 1), (anyT = true);
    }
    if (!anyT) return false;
    // quick reject: is any target pixel within `limit` of the source at all?
    const notT = new Uint8Array(w * h);
    for (let i = 0; i < notT.length; i++) notT[i] = subT[i] ? 0 : 1;
    const dwin = distanceToZero(cv, notT, w, h);
    let minD = Infinity;
    for (let i = 0; i < subFrom.length; i++) if (subFrom[i] && dwin[i] < minD) minD = dwin[i];
    if (minD > limit) return false;
    const allowed = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const li = y * w + x, gi = (b.y0 + y) * W + b.x0 + x;
      allowed[li] = !roomsPx[gi] || subFrom[li] || subT[li] ? 1 : 0;
    }
    const path = geodesicPath(subFrom, subT, allowed, w, h);
    if (!path) return false;
    // draw the doorway (radius doorW) but only over allowed pixels; the source joins the network
    lastAdded = [];
    for (const gi of from.list) if (!net[gi]) (net[gi] = 1), lastAdded.push(gi);
    for (const li of path) {
      const px = b.x0 + (li % w), py = b.y0 + Math.floor(li / w);
      for (const [dx, dy] of foot) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const gi = y * W + x;
        if ((!roomsPx[gi] || from.has(gi) || target(gi)) && !net[gi]) (net[gi] = 1), lastAdded.push(gi);
      }
    }
    const mid = path[Math.floor(path.length / 2)];
    doors.push({ x: b.x0 + (mid % w), y: b.y0 + Math.floor(mid / w), room: roomId, pass });
    return true;
  };

  const roomSet = (rid: number) => pixelSet(lab, W, (v) => v === rid, objs[rid - 1]!);
  const isHallNet = (gi: number) => net[gi] === 1; // snapshot not needed: pass 1 targets the original hallway mask
  const hallMask = net.slice();

  lap("setup + bridges");
  // Pass 1: each room -> nearest hallway piece.
  for (const rid of [...remaining].sort((a, b) => a - b)) link(roomSet(rid), (gi) => hallMask[gi] === 1, maxd * 2, 1, rid);

  // Manual doorways from the editor (point pairs): carve a straight walkable line.
  for (const [[ax, ay], [bx, by]] of opts.extraDoors ?? []) drawLine(net, W, H, ax, ay, bx, by, doorW);

  lap("pass 1");
  // Pass 2: the hallway network (net minus rooms) must be one piece; join pieces hallway-to-hallway.
  for (let iter = 0; iter < 60; iter++) {
    const hn = new Uint8Array(W * H);
    for (let i = 0; i < hn.length; i++) hn[i] = net[i] && !roomsPx[i] ? 1 : 0;
    const { lab: comps, n } = label(hn, W, H, 8);
    const main = mainComponent(comps, n, lab, seed);
    const sizes = new Int32Array(n + 1);
    for (let i = 0; i < comps.length; i++) sizes[comps[i]]++;
    const cands: PixelSet[] = [];
    const compBoxes = findObjects(comps, W, H, n);
    for (let c = 1; c <= n; c++) if (sizes[c] >= 20 && c !== main) cands.push(pixelSet(comps, W, (v) => v === c, compBoxes[c - 1]!));
    for (const r of [...remaining].sort((a, b) => a - b)) {
      const s = roomSet(r);
      if (!s.list.some((gi) => net[gi])) cands.push(s);
    }
    if (!cands.length) break;
    const notMain = new Uint8Array(W * H);
    for (let i = 0; i < notMain.length; i++) notMain[i] = comps[i] === main ? 0 : 1;
    const dist = distanceToZero(cv, notMain, W, H);
    const minDist = (s: PixelSet) => s.list.reduce((m, gi) => Math.min(m, dist[gi]), Infinity);
    const sorted = cands.map((s) => ({ s, d: minDist(s) })).sort((a, b) => a.d - b.d).map((x) => x.s);
    let linked = false;
    for (const c of sorted.slice(0, 6)) {
      if (link(c, (gi) => comps[gi] === main, maxd * 2, 2, c.room ?? 0)) {
        linked = true;
        break;
      }
    }
    if (!linked) break;
  }

  lap("pass 2");
  // Pass 3: rooms beside densely drawn hallways (lockers, stairs): search ~6x farther -> "doorway guessed".
  const longDoors: string[] = [];
  const guessed = new Set<number>();
  const fullMain = () => {
    const { lab: comps, n } = label(net, W, H, 8);
    return { comps, main: mainComponent(comps, n, lab, seed) };
  };
  for (let rep = 0; rep < 4; rep++) {
    let added = false;
    const { comps, main } = fullMain();
    // SPEED (identical output): instead of relabeling the whole image after every new door, merge into the main
    // component every component the new pixels touch (8-neighbours). That is exactly the component a full relabel
    // would find, because the new pixels form one connected path from the room to the main network.
    const mainIds = new Set([main]);
    const isMain = (gi: number) => mainIds.has(comps[gi]);
    const absorb = (pixels: number[]) => {
      for (const gi of pixels) {
        comps[gi] = main;
        const x = gi % W, y = (gi - x) / W;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (net[j] && comps[j]) mainIds.add(comps[j]);
        }
      }
    };
    for (const rid of [...remaining].sort((a, b) => a - b)) {
      const room = roomSet(rid);
      if (room.list.some((gi) => isMain(gi))) continue;
      // the room plus whatever small network piece it's already attached to (e.g. a vestibule)
      const attached = new Set<number>();
      for (const gi of room.list) if (net[gi] && comps[gi]) attached.add(comps[gi]);
      const piece = attached.size ? unionSet(room, comps, W, attached) : room;
      if (link(piece, (gi) => isMain(gi) && !roomsPx[gi], maxd * 6, 3, rid)) {
        longDoors.push(labels[String(rid)]?.name ?? String(rid));
        guessed.add(rid);
        added = true;
        absorb([...lastAdded, ...piece.list]);
      }
    }
    if (!added) break;
  }

  lap("pass 3");
  // Pass 4: staff rooms reachable only through the library / a staff office (last resort, visible note).
  const viaIds = new Set(rooms.filter((r) => VIA_TYPES.has(r.type)).map((r) => r.id));
  const viaRooms: string[] = [];
  for (const rid of [...remaining].sort((a, b) => a - b)) {
    const room = roomSet(rid);
    if (room.list.some((gi) => net[gi])) continue;
    if (link(room, (gi) => net[gi] === 1 && viaIds.has(lab[gi]), maxd * 6, 4, rid)) viaRooms.push(labels[String(rid)]?.name ?? String(rid));
  }

  lap("pass 4");
  // Final walking network = the 4-connected piece containing the main hallway's first pixel.
  const { lab: ncomp } = label(net, W, H, 4);
  let seedComp = 0;
  for (let i = 0; i < lab.length; i++) if (lab[i] === seed) {
    seedComp = ncomp[i];
    break;
  }
  const network = new Uint8Array(W * H);
  for (let i = 0; i < network.length; i++) network[i] = ncomp[i] === seedComp && seedComp ? 1 : 0;

  // ---- routing grid: half resolution, ANY-pooling (a cell is walkable if any of its pixels is) ----
  const h2 = Math.floor(H / f), w2 = Math.floor(W / f);
  const walk2 = new Uint8Array(w2 * h2), disp = new Uint16Array(w2 * h2), grid = new Uint16Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    let any = 0;
    for (let dy = 0; dy < f && !any; dy++) for (let dx = 0; dx < f; dx++) if (network[(y * f + dy) * W + x * f + dx]) {
      any = 1;
      break;
    }
    const c = y * w2 + x;
    walk2[c] = any;
    disp[c] = lut[lab[y * f * W + x * f]] ?? 0;
    grid[c] = any ? (disp[c] || 65535) : 0;
  }
  const { cc, big } = withMats((t) => {
    const src = t(new cv.Mat(h2, w2, cv.CV_8UC1));
    src.data.set(walk2);
    const out = t(new cv.Mat());
    const n = cv.connectedComponents(src, out, 4, cv.CV_32S);
    const cc = new Int32Array(out.data32S);
    const sizes = new Int32Array(n);
    for (let i = 0; i < cc.length; i++) sizes[cc[i]]++;
    let big = 1;
    for (let i = 2; i < n; i++) if (sizes[i] > sizes[big]) big = i;
    return { cc, big };
  });
  const reach = new Set<number>();
  for (let i = 0; i < cc.length; i++) {
    if (cc[i] !== big) grid[i] = 0;
    else reach.add(disp[i]);
  }

  lap("grid");
  // ---- "reachable" follows the routing rule exactly: from the main hallway without cutting through rooms,
  //      except staff rooms that open only into the library / a staff office ----
  const hallOnly = new Uint8Array(W * H);
  for (let i = 0; i < hallOnly.length; i++) hallOnly[i] = network[i] && !roomsPx[i] ? 1 : 0;
  const { lab: hc, n: hn } = label(hallOnly, W, H, 8);
  const mainH = mainComponent(hc, hn, lab, seed);
  const mainHMask = new Uint8Array(W * H);
  for (let i = 0; i < hc.length; i++) mainHMask[i] = hc[i] === mainH && mainH ? 1 : 0;
  const nearMain = dilateCross(mainHMask, W, H, 3);
  const ok = new Set<number>();
  for (let i = 0; i < lab.length; i++) if (nearMain[i] && lab[i]) ok.add(lab[i]);
  for (const r of rooms) {
    if (!VIA_TYPES.has(r.type) || !ok.has(r.id)) continue;
    // SPEED: work in the room's bounding box + 4 px (the dilation radius), not the whole image
    const sl = objs[r.id - 1]!;
    const b = { x0: Math.max(0, sl.x0 - 4), y0: Math.max(0, sl.y0 - 4), x1: Math.min(W, sl.x1 + 4), y1: Math.min(H, sl.y1 + 4) };
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const vm = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gi = (b.y0 + y) * W + b.x0 + x;
      vm[y * w + x] = network[gi] && lab[gi] === r.id ? 1 : 0;
    }
    const ring = dilateCross(vm, w, h, 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gi = (b.y0 + y) * W + b.x0 + x;
      if (ring[y * w + x] && network[gi] && lab[gi]) ok.add(lab[gi]);
    }
  }
  for (const r of rooms) {
    r.reachable = reach.has(r.i) && !NONWALK.has(r.type) && ok.has(r.id);
    r.guessed_door = guessed.has(r.id);
    r.via = viaRooms.includes(r.name);
  }

  // hallway width: distance (in grid cells) to the nearest non-walkable cell (cv2 DIST_L2, mask 3)
  const wdist = distanceToZero(cv, walk2, w2, h2, false);
  const width = new Uint8Array(w2 * h2);
  for (let i = 0; i < width.length; i++) width[i] = Math.min(255, Math.max(0, Math.trunc(wdist[i])));

  lap("reachability + width");
  const walkable = rooms.filter((r) => !NONWALK.has(r.type));
  return {
    rooms, doors, grid, disp, width, w: w2, h: h2, f, scale: m2PerPx,
    stats: {
      bridged_px: bridged, long_doors: longDoors, spaces: rooms.length, labeled: rooms.filter((r) => r.labeled).length, doors: doors.length,
      walkable: walkable.length, connected: rooms.filter((r) => r.reachable).length,
      unconnected: walkable.filter((r) => !r.reachable).map((r) => r.name), via_rooms: viaRooms,
    },
  };
  void typeOf;
  void isHallNet;
}

// ---------------- helpers ----------------

type PixelSet = { list: number[]; has: (gi: number) => boolean; box: BBox; room?: number };

function pixelSet(arr: Int32Array, W: number, pred: (v: number) => boolean, box: BBox, room?: number): PixelSet {
  const list: number[] = [];
  for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) if (pred(arr[y * W + x])) list.push(y * W + x);
  const set = new Set(list);
  return { list, has: (gi) => set.has(gi), box, room };
}

function unionSet(a: PixelSet, comps: Int32Array, W: number, compIds: Set<number>): PixelSet {
  const list = [...a.list];
  const box = { ...a.box };
  for (let i = 0; i < comps.length; i++) {
    if (!compIds.has(comps[i])) continue;
    list.push(i);
    const x = i % W, y = (i - x) / W;
    if (x < box.x0) box.x0 = x;
    if (y < box.y0) box.y0 = y;
    if (x + 1 > box.x1) box.x1 = x + 1;
    if (y + 1 > box.y1) box.y1 = y + 1;
  }
  const set = new Set(list);
  return { list: [...set], has: (gi) => set.has(gi), box, room: a.room };
}

// The component containing most of the seed hallway's pixels (np.bincount(...).argmax()).
function mainComponent(comps: Int32Array, n: number, lab: Labels, seed: number): number {
  const counts = new Int32Array(n + 1);
  for (let i = 0; i < comps.length; i++) if (lab[i] === seed && comps[i]) counts[comps[i]]++;
  let best = 0;
  for (let c = 1; c <= n; c++) if (counts[c] > counts[best]) best = c;
  return best;
}

/*
  Geodesic shortest path (like skimage.graph.MCP_Geometric with costs 1 / infinity): 8-neighbour moves cost
  1 (straight) or √2 (diagonal); only `allowed` pixels may be crossed. Starts = the source's boundary pixels,
  stop at the first target pixel reached. Returns the pixel path (target -> start) or null.
*/
function geodesicPath(from: Mask, target: Mask, allowed: Mask, w: number, h: number): number[] | null {
  const dist = new Float64Array(w * h).fill(Infinity);
  const prev = new Int32Array(w * h).fill(-1);
  const done = new Uint8Array(w * h);
  const heap = new MinHeap();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!from[i]) continue;
    // boundary pixel of the source: has an edge neighbour (inside the window) that isn't source
    const edge = (x > 0 && !from[i - 1]) || (x < w - 1 && !from[i + 1]) || (y > 0 && !from[i - w]) || (y < h - 1 && !from[i + w]);
    if (edge && allowed[i]) {
      dist[i] = 0;
      heap.push(i, 0);
    }
  }
  const SQ2 = Math.SQRT2;
  let end = -1;
  while (heap.size) {
    const i = heap.pop();
    if (done[i]) continue;
    done[i] = 1;
    if (target[i]) {
      end = i;
      break;
    }
    const x = i % w, y = (i - x) / w, d = dist[i];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!allowed[j] || done[j]) continue;
      const nd = d + (dx && dy ? SQ2 : 1);
      if (nd < dist[j]) {
        dist[j] = nd;
        prev[j] = i;
        heap.push(j, nd);
      }
    }
  }
  if (end < 0) return null;
  // Like np.argmin over all target costs: the first (raster-order) target pixel with the minimal cost.
  const best = dist[end];
  for (let i = 0; i < target.length; i++) if (target[i] && Math.abs(dist[i] - best) < 1e-9) {
    end = i;
    break;
  }
  const path: number[] = [];
  for (let c = end; c >= 0; c = prev[c]) path.push(c);
  return path;
}

// Simplified outline of a room (largest contour) in image pixels + total perimeter (px).
function outline(cv: CV, m: Mask, w: number, h: number, sl: BBox, eps: number): { poly: [number, number][]; perim: number } {
  return withMats((t) => {
    const src = t(new cv.Mat(h, w, cv.CV_8UC1));
    src.data.set(m);
    const contours = t(new cv.MatVector());
    const hier = t(new cv.Mat());
    cv.findContours(src, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE, new cv.Point(sl.x0, sl.y0));
    let perim = 0, best = -1, bestA = -1;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      perim += cv.arcLength(c, true);
      const a = cv.contourArea(c);
      if (a > bestA) (bestA = a), (best = i);
      c.delete();
    }
    if (best < 0) return { poly: [], perim };
    const c = contours.get(best);
    const approx = t(new cv.Mat());
    cv.approxPolyDP(c, approx, eps, true);
    c.delete();
    const pts = approx.data32S as Int32Array;
    const poly: [number, number][] = [];
    for (let i = 0; i < pts.length; i += 2) poly.push([pts[i], pts[i + 1]]);
    return { poly, perim };
  });
}

function drawLine(net: Uint8Array, W: number, H: number, ax: number, ay: number, bx: number, by: number, r: number) {
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
  for (let s = 0; s <= n; s++) {
    const x = Math.round(ax + ((bx - ax) * s) / n), y = Math.round(ay + ((by - ay) * s) / n);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) net[yy * W + xx] = 1;
    }
  }
}
