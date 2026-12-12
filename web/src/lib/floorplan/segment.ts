/*
  Step 1 of the floor plan reader (port of floorplan_tool/segment.py): find enclosed spaces with classic
  computer vision. Lessons kept from the reference:
  - colored stickers / highlights are background, not walls
  - door gaps are closed with a small dilation so each room is one region (kernel ≈ width/175)
  - the outside is sealed with a heavy closing that also uses FAINT walls (< 200), flood-filled from the border,
    then grown back to the wall line with a kernel SIZE of 2·(kh/2)+7 (not radius: a bug we hit)
  - the thin leftover strip just outside the wall is dropped
*/
import { closeMorph, dilate, distanceToZero, matU8, u8, withMats, type CV } from "./cvutil";
import { count, crop, dilateCross, edtToFeature, fillHoles, findObjects, label, uniqueLabels, type Labels, type Mask } from "./grid";

export type RGBA = { data: Uint8ClampedArray; width: number; height: number };

// Python's int(round(x)) | 1 (round half to even, then force odd).
export const oddRound = (x: number) => roundHalfEven(x) | 1;
export function roundHalfEven(x: number) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/*
  Grayscale + "colored" mask exactly as OpenCV computes them from BGR:
  colored = HSV saturation > 80 and value > 80 (stickers, highlights, colored arrows).
*/
export function grayAndColored(cv: CV, img: RGBA): { gray: Uint8Array; colored: Uint8Array } {
  return withMats((t) => {
    const W = img.width, H = img.height;
    const rgba = t(cv.matFromImageData ? cv.matFromImageData(img) : rgbaMat(cv, img));
    const bgr = t(new cv.Mat());
    cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
    const g = t(new cv.Mat());
    cv.cvtColor(bgr, g, cv.COLOR_BGR2GRAY);
    const hsv = t(new cv.Mat());
    cv.cvtColor(bgr, hsv, cv.COLOR_BGR2HSV);
    const hd = hsv.data as Uint8Array;
    const colored = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) colored[i] = hd[3 * i + 1] > 80 && hd[3 * i + 2] > 80 ? 1 : 0;
    return { gray: u8(g), colored };
  });
}

function rgbaMat(cv: CV, img: RGBA) {
  const m = new cv.Mat(img.height, img.width, cv.CV_8UC4);
  m.data.set(img.data);
  return m;
}

/*
  Phone photos are often darker on one side (shadow). Divide out the paper's brightness so white is white everywhere,
  otherwise a shadowed wing reads as solid wall (on TJ floor 1 the whole right wing vanished). Same as the Python
  reference's flatten_lighting: background = max filter (rect k) + box blur (3k); only applied when the paper
  brightness varies by more than 30 gray levels (p95 - p5), so clean scans are unchanged. Float32 arithmetic is
  reproduced exactly (Math.fround) so results match the reference bit for bit.
*/
export function flattenLighting(cv: CV, img: RGBA, minSpread = 30): { img: RGBA; flattened: boolean } {
  const W = img.width, H = img.height;
  const k = Math.max(15, oddRound(W / 40));
  const bg = withMats((t) => {
    const rgba = t(rgbaMat(cv, img));
    const bgr = t(new cv.Mat());
    cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
    const g = t(new cv.Mat());
    cv.cvtColor(bgr, g, cv.COLOR_BGR2GRAY);
    const d = t(new cv.Mat());
    cv.dilate(g, d, t(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k))));
    const b = t(new cv.Mat());
    cv.blur(d, b, new cv.Size(k * 3, k * 3));
    return u8(b);
  });
  const sorted = Uint8Array.from(bg).sort();
  const pct = (p: number) => {
    const pos = ((sorted.length - 1) * p) / 100, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  if (pct(95) - pct(5) <= minSpread) return { img, flattened: false };
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < W * H; i++) {
    const f = Math.fround(255 / Math.max(bg[i], 1));
    for (let c = 0; c < 3; c++) {
      const v = Math.fround(img.data[4 * i + c] * f);
      out[4 * i + c] = v >= 255 ? 255 : Math.trunc(v);
    }
    out[4 * i + 3] = img.data[4 * i + 3];
  }
  return { img: { data: out, width: W, height: H }, flattened: true };
}

export type SegmentOptions = { wallThresh?: number; minArea?: number; kernel?: number; sealDiv?: number; sealThresh?: number };

export function segment(cv: CV, gray: Uint8Array, colored: Uint8Array, W: number, H: number, o: SegmentOptions = {}): { lab: Labels; walls: Mask } {
  const wallThresh = o.wallThresh ?? 150;
  const sealThresh = o.sealThresh ?? 200;
  const k = o.kernel ?? Math.max(5, oddRound(W / 175));
  const minArea = o.minArea ?? Math.trunc((W / 1560) ** 2 * 400);
  const g = gray.slice();
  for (let i = 0; i < g.length; i++) if (colored[i]) g[i] = 255;
  const walls = new Uint8Array(W * H);
  const faint = new Uint8Array(W * H);
  for (let i = 0; i < g.length; i++) {
    walls[i] = g[i] < wallThresh ? 1 : 0;
    faint[i] = g[i] < sealThresh ? 1 : 0;
  }
  const closed = dilate(cv, walls, W, H, "rect", k);
  const free = new Uint8Array(W * H);
  for (let i = 0; i < free.length; i++) free[i] = closed[i] === 0 ? 1 : 0;

  // Seal the outside (exterior door gaps would otherwise flood hallways and get them thrown away).
  const kh = Math.max(15, oddRound(W / (o.sealDiv ?? 40)));
  const heavy = dilate(cv, faint, W, H, "ellipse", kh);
  const outsideSeed = floodFromCorners(cv, heavy, W, H);
  const ko = 2 * Math.floor(kh / 2) + 7; // kernel SIZE, i.e. radius kh/2 + 3
  const outside = dilate(cv, outsideSeed, W, H, "ellipse", ko);
  for (let i = 0; i < free.length; i++) if (outside[i]) free[i] = 0;

  // Connected components with stats. NOTE: the Python reference calls cv2.connectedComponentsWithStats(free, 4),
  // but there the 4 lands in the `labels` slot, so it really uses the DEFAULT connectivity, 8. We match what the
  // reference actually does (identical on the synthetic plan; differs on real photos with diagonal walls).
  const { lab, n, stats } = withMats((t) => {
    const src = t(matU8(cv, free, W, H));
    const labels = t(new cv.Mat());
    const st = t(new cv.Mat());
    const cent = t(new cv.Mat());
    const n = cv.connectedComponentsWithStats(src, labels, st, cent, 8, cv.CV_32S);
    return { lab: new Int32Array(labels.data32S), n, stats: new Int32Array(st.data32S) };
  });
  const nearOut = dilate(cv, outside, W, H, "rect", 9);
  const keep = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const x = stats[i * 5], y = stats[i * 5 + 1], w = stats[i * 5 + 2], h = stats[i * 5 + 3], a = stats[i * 5 + 4];
    if (a) {
      let near = 0;
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (nearOut[yy * W + xx] && lab[yy * W + xx] === i) near++;
      if (near > 0.3 * a) continue; // thin leftover strip just outside the building wall
    }
    const touches = x === 0 || y === 0 || x + w >= W - 1 || y + h >= H - 1;
    if (a < minArea || (touches && a > 20 * minArea * 2.5)) continue; // tiny specks / the outside
    keep[i] = 1;
  }
  for (let i = 0; i < lab.length; i++) if (!keep[lab[i]]) lab[i] = 0;
  return { lab, walls };
}

// cv2.floodFill from the 4 corners on (heavy == 0) and return the filled area as a mask.
function floodFromCorners(cv: CV, heavy: Uint8Array, W: number, H: number): Uint8Array {
  return withMats((t) => {
    const ffData = new Uint8Array(W * H);
    for (let i = 0; i < ffData.length; i++) ffData[i] = heavy[i] === 0 ? 255 : 0;
    const ff = t(matU8(cv, ffData, W, H));
    const mask = t(cv.Mat.zeros(H + 2, W + 2, cv.CV_8UC1));
    for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]]) {
      if (ff.data[y * W + x] === 255) cv.floodFill(ff, mask, new cv.Point(x, y), new cv.Scalar(128));
    }
    const d = ff.data as Uint8Array;
    const out = new Uint8Array(W * H);
    for (let i = 0; i < out.length; i++) out[i] = d[i] === 128 ? 1 : 0;
    return out;
  });
}

// Fill holes left by printed labels inside rooms (never hallways/courtyards; refuse fills that swallow other spaces).
export function fillTextHoles(lab: Labels, W: number, H: number, skip: Set<number>): Labels {
  const objs = findObjects(lab, W, H);
  for (const rid of uniqueLabels(lab)) {
    if (skip.has(rid)) continue;
    const b = objs[rid - 1]!;
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const sub = crop(lab, W, b);
    const m = new Uint8Array(w * h);
    let mSum = 0;
    for (let i = 0; i < m.length; i++) if (sub[i] === rid) (m[i] = 1), mSum++;
    // The reference measures m.sum() over the whole image; within the bbox it's the same count.
    const f = fillHoles(m, w, h);
    let add = 0;
    for (let i = 0; i < f.length; i++) if (f[i] && sub[i] === 0) add++;
    if (add > 0.5 * mSum) continue; // not text: the region encloses other spaces
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (f[i] && sub[i] === 0) lab[(b.y0 + y) * W + b.x0 + x] = rid;
    }
  }
  return lab;
}

export type Region = { id: number; area_px: number; cx: number; cy: number; bbox: [number, number, number, number] };

export function regions(lab: Labels, W: number, H: number): Region[] {
  const acc = new Map<number, { a: number; sx: number; sy: number; x0: number; y0: number; x1: number; y1: number }>();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = lab[y * W + x];
    if (!v) continue;
    let r = acc.get(v);
    if (!r) acc.set(v, (r = { a: 0, sx: 0, sy: 0, x0: x, y0: y, x1: x, y1: y }));
    r.a++;
    r.sx += x;
    r.sy += y;
    if (x < r.x0) r.x0 = x;
    if (x > r.x1) r.x1 = x;
    if (y > r.y1) r.y1 = y;
  }
  return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([id, r]) => ({ id, area_px: r.a, cx: r.sx / r.a, cy: r.sy / r.a, bbox: [r.x0, r.y0, r.x1, r.y1] }));
}

/*
  Narrow hallways (~12 px on a 1560 px map) get pinched shut by the door-closing step. Re-run segmentation with a
  smaller kernel and give back to the hallway any free space the normal pass lost, but never the halo just inside
  a room (e.g. around a gym floor).
*/
export function extendHallways(cv: CV, gray: Uint8Array, colored: Uint8Array, lab: Labels, W: number, H: number, hallIds: Set<number>, o: { kernel?: number; minOverlap?: number; wallThresh?: number } = {}): { lab: Labels; grown: number } {
  if (!hallIds.size) return { lab, grown: 0 };
  const k = o.kernel ?? Math.max(5, oddRound(W / 175));
  const { lab: lab2 } = segment(cv, gray, colored, W, H, { kernel: Math.max(3, k - 2), wallThresh: o.wallThresh ?? 150 });
  const hall = new Uint8Array(W * H);
  for (let i = 0; i < hall.length; i++) if (hallIds.has(lab[i])) hall[i] = 1;
  const tot = new Map<number, number>(), inHall = new Map<number, number>();
  for (let i = 0; i < lab2.length; i++) {
    const r = lab2[i];
    if (!r) continue;
    tot.set(r, (tot.get(r) ?? 0) + 1);
    if (hall[i]) inHall.set(r, (inHall.get(r) ?? 0) + 1);
  }
  const keep = new Set<number>();
  for (const [r, c] of inHall) if (c / tot.get(r)! >= (o.minOverlap ?? 0.3)) keep.add(r);
  const grow = new Uint8Array(W * H);
  const rooms = new Uint8Array(W * H);
  for (let i = 0; i < lab.length; i++) {
    if (keep.has(lab2[i]) && lab[i] === 0) grow[i] = 1;
    if (lab[i] !== 0 && !hall[i]) rooms[i] = 1;
  }
  // distance_transform_edt(~rooms) <= 5  -> pixels within 5 px of a room are not given to the hallway
  const nearRoom = edtToFeature(rooms, W, H).dist2;
  let any = 0;
  for (let i = 0; i < grow.length; i++) {
    if (grow[i] && nearRoom[i] <= 25) grow[i] = 0;
    any += grow[i];
  }
  if (!any) return { lab, grown: 0 };
  const { nearest } = edtToFeature(hall, W, H);
  const out = lab.slice();
  for (let i = 0; i < grow.length; i++) if (grow[i]) out[i] = lab[nearest[i]];
  return { lab: out, grown: any };
}

export type LabelInfo = { name: string; type: string; labeled?: boolean; confidence?: number; [k: string]: unknown };
export type LabelMap = Record<string, LabelInfo>;

// Unlabeled spaces enclosed by a single room (door-swing arcs, gym court lines) belong to that room.
export function mergeSlivers(lab: Labels, W: number, H: number, labs: LabelMap, m2PerPx: number, maxM2 = 500, keepTypes = new Set(["hallway", "lobby"])): number {
  let merged = 0;
  const objs = findObjects(lab, W, H);
  for (const rid of uniqueLabels(lab)) {
    const info = labs[String(rid)] ?? ({} as LabelInfo);
    if (info.labeled || keepTypes.has(info.type)) continue;
    const sl = objs[rid - 1];
    if (!sl) continue;
    const b = { x0: Math.max(0, sl.x0 - 7), y0: Math.max(0, sl.y0 - 7), x1: Math.min(W, sl.x1 + 7), y1: Math.min(H, sl.y1 + 7) };
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const win = crop(lab, W, b);
    const m = new Uint8Array(w * h);
    let mSum = 0;
    for (let i = 0; i < m.length; i++) if (win[i] === rid) (m[i] = 1), mSum++;
    if (mSum * m2PerPx > maxM2) continue;
    const dil = dilateCross(m, w, h, 6);
    const counts = new Map<number, number>();
    let ringN = 0;
    for (let i = 0; i < m.length; i++) {
      if (dil[i] && !m[i]) {
        ringN++;
        counts.set(win[i], (counts.get(win[i]) ?? 0) + 1);
      }
    }
    const others = [...counts.keys()].filter((o) => o !== 0 && o !== rid);
    if (others.length === 1 && counts.get(others[0])! / ringN > 0.5 && !keepTypes.has(labs[String(others[0])]?.type)) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) lab[(b.y0 + y) * W + b.x0 + x] = others[0];
      delete labs[String(rid)];
      merged++;
    }
  }
  return merged;
}

// Split non-hallway spaces along faint (light gray) walls when that gives big pieces (each >= 20% of the space).
export function splitByFaintWalls(cv: CV, gray: Uint8Array, lab: Labels, W: number, H: number, labs: LabelMap, m2PerPx: number, o: { faintThresh?: number; minPart?: number; minM2?: number } = {}): number {
  const faint0 = new Uint8Array(W * H);
  for (let i = 0; i < faint0.length; i++) faint0[i] = gray[i] < (o.faintThresh ?? 200) ? 1 : 0;
  const k = Math.max(3, oddRound(W / 400));
  const faint = dilate(cv, faint0, W, H, "rect", k);
  let nxt = 0;
  for (let i = 0; i < lab.length; i++) if (lab[i] > nxt) nxt = lab[i];
  nxt += 1;
  let splits = 0;
  const skipTypes = new Set(["hallway", "lobby", "outdoor", "gym", "cafeteria", "auditorium"]);
  const objs = findObjects(lab, W, H);
  for (const rid of uniqueLabels(lab)) {
    const info = labs[String(rid)] ?? ({} as LabelInfo);
    if (skipTypes.has(info.type)) continue;
    const sl = objs[rid - 1];
    if (!sl) continue;
    const w = sl.x1 - sl.x0, h = sl.y1 - sl.y0;
    const win = crop(lab, W, sl);
    const fw = crop(faint, W, sl);
    const m = new Uint8Array(w * h);
    const inner = new Uint8Array(w * h);
    let mSum = 0;
    for (let i = 0; i < m.length; i++) {
      if (win[i] === rid) {
        m[i] = 1;
        mSum++;
        if (!fw[i]) inner[i] = 1;
      }
    }
    const { lab: parts, n } = label(inner, w, h, 4);
    if (n < 2) continue;
    const sizes = new Array(n).fill(0);
    for (let i = 0; i < parts.length; i++) if (parts[i]) sizes[parts[i] - 1]++;
    const big: number[] = [];
    sizes.forEach((s, i) => {
      if (s >= (o.minPart ?? 0.2) * mSum && s * m2PerPx >= (o.minM2 ?? 15)) big.push(i + 1);
    });
    if (big.length < 2) continue;
    const bigSet = new Set(big);
    const core = new Uint8Array(w * h);
    for (let i = 0; i < core.length; i++) if (bigSet.has(parts[i])) core[i] = 1;
    const { nearest } = edtToFeature(core, w, h);
    if (info.labeled) labs[String(rid)] = { ...info, name: `${info.name ?? "Space"} (part 1)` };
    big.forEach((bId, j) => {
      if (j === 0) return;
      for (let i = 0; i < m.length; i++) {
        if (m[i] && parts[nearest[i]] === bId) lab[(sl.y0 + Math.floor(i / w)) * W + sl.x0 + (i % w)] = nxt;
      }
      labs[String(nxt)] = {
        ...info,
        name: info.labeled ? `${info.name ?? "Space"} (part ${j + 1})` : `${cap(info.type ?? "space")} (#${nxt})`,
        labeled: false,
      };
      nxt++;
    });
    splits++;
  }
  return splits;
}

// Python str.capitalize(): first letter upper, rest lower.
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

// re-export helpers used by the pipeline
export { count, closeMorph, distanceToZero };
