/*
  Typed-array image tools that replace the SciPy functions used by the Python reference (floorplan_tool/).
  Images are flat arrays in row-major order: pixel (x, y) is at index y * W + x.
  - Mask: Uint8Array of 0/1
  - Labels: Int32Array (0 = background, 1..n = region id)
  Everything works on plain typed arrays (fast, transferable between threads, no per-pixel objects).
*/

export type Mask = Uint8Array;
export type Labels = Int32Array;
export type BBox = { x0: number; y0: number; x1: number; y1: number }; // x1/y1 exclusive

// scipy.ndimage.label: connected regions numbered in the order their FIRST pixel appears in a raster scan.
// conn 4 = edge neighbours (SciPy's default "cross"), 8 = also diagonals (structure = ones(3,3)).
export function label(mask: Mask, W: number, H: number, conn: 4 | 8 = 4): { lab: Labels; n: number } {
  const lab = new Int32Array(W * H);
  const parent: number[] = [0];
  const find = (a: number) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  let next = 1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      const nb: number[] = [];
      if (x > 0 && lab[i - 1]) nb.push(lab[i - 1]);
      if (y > 0 && lab[i - W]) nb.push(lab[i - W]);
      if (conn === 8 && y > 0) {
        if (x > 0 && lab[i - W - 1]) nb.push(lab[i - W - 1]);
        if (x < W - 1 && lab[i - W + 1]) nb.push(lab[i - W + 1]);
      }
      if (!nb.length) {
        parent.push(next);
        lab[i] = next++;
      } else {
        let m = nb[0];
        for (const v of nb) m = Math.min(m, v);
        lab[i] = m;
        for (const v of nb) union(m, v);
      }
    }
  }
  // Renumber by first appearance in raster order (SciPy's convention).
  const remap = new Int32Array(next);
  let n = 0;
  for (let i = 0; i < lab.length; i++) {
    if (!lab[i]) continue;
    const r = find(lab[i]);
    if (!remap[r]) remap[r] = ++n;
    lab[i] = remap[r];
  }
  return { lab, n };
}

// scipy.ndimage.find_objects: bounding box of every label 1..max (null if a label is absent).
export function findObjects(lab: Labels, W: number, H: number, maxLabel?: number): (BBox | null)[] {
  let mx = maxLabel ?? 0;
  if (maxLabel === undefined) for (let i = 0; i < lab.length; i++) if (lab[i] > mx) mx = lab[i];
  const out: (BBox | null)[] = new Array(mx).fill(null);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = lab[y * W + x];
      if (v <= 0 || v > mx) continue;
      const b = out[v - 1];
      if (!b) out[v - 1] = { x0: x, y0: y, x1: x + 1, y1: y + 1 };
      else {
        if (x < b.x0) b.x0 = x;
        if (x + 1 > b.x1) b.x1 = x + 1;
        if (y + 1 > b.y1) b.y1 = y + 1;
      }
    }
  }
  return out;
}

// Sorted unique non-zero labels (numpy.unique without 0).
export function uniqueLabels(lab: Labels): number[] {
  const seen = new Set<number>();
  for (let i = 0; i < lab.length; i++) if (lab[i]) seen.add(lab[i]);
  return [...seen].sort((a, b) => a - b);
}

export function maxLabel(lab: Labels) {
  let m = 0;
  for (let i = 0; i < lab.length; i++) if (lab[i] > m) m = lab[i];
  return m;
}

// Copy a window [x0,x1) x [y0,y1) out of a full-size array.
export function crop<T extends Uint8Array | Int32Array | Float32Array>(a: T, W: number, b: BBox): T {
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const out = new (a.constructor as { new (n: number): T })(w * h);
  for (let y = 0; y < h; y++) out.set(a.subarray((b.y0 + y) * W + b.x0, (b.y0 + y) * W + b.x1), y * w);
  return out;
}

// scipy.ndimage.binary_fill_holes (default cross structure): background not reachable from the border = hole.
export function fillHoles(m: Mask, w: number, h: number): Mask {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!m[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

// scipy.ndimage.binary_dilation(m, iterations=k) with the default cross: same as growing by a "diamond"
// of radius k (each step adds the 4 edge neighbours). Border counts as background.
export function dilateCross(m: Mask, w: number, h: number, iterations: number): Mask {
  let cur = m.slice();
  for (let it = 0; it < iterations; it++) {
    const nxt = cur.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cur[i]) continue;
        if ((x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w])) nxt[i] = 1;
      }
    }
    cur = nxt;
  }
  return cur;
}

/*
  Exact Euclidean distance transform with nearest-feature indices (scipy.ndimage.distance_transform_edt with
  return_indices=True, called on ~feature). For every pixel: distance to the nearest pixel where feature = 1, and
  that pixel's index. Felzenszwalb & Huttenlocher's two-pass lower-envelope algorithm (exact, linear time).
*/
export function edtToFeature(feature: Mask, w: number, h: number): { dist2: Float64Array; nearest: Int32Array } {
  const INF = 1e20;
  const f = new Float64Array(w * h);
  const ix = new Int32Array(w * h); // column of the nearest feature after pass 1 (per row), then full index
  // Pass 1: along each column, 1D distance (squared) to nearest feature in that column.
  const g = new Float64Array(w * h);
  const gy = new Int32Array(w * h);
  const col = new Float64Array(h), colOut = new Float64Array(h);
  const colArg = new Int32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = feature[y * w + x] ? 0 : INF;
    edt1d(col, h, colOut, colArg);
    for (let y = 0; y < h; y++) {
      g[y * w + x] = colOut[y];
      gy[y * w + x] = colArg[y];
    }
  }
  // Pass 2: along each row, combine.
  const row = new Float64Array(w), rowOut = new Float64Array(w);
  const rowArg = new Int32Array(w);
  const nearest = new Int32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = g[y * w + x];
    edt1d(row, w, rowOut, rowArg);
    for (let x = 0; x < w; x++) {
      f[y * w + x] = rowOut[x];
      const sx = rowArg[x];
      ix[y * w + x] = sx;
      nearest[y * w + x] = gy[y * w + sx] * w + sx;
    }
  }
  return { dist2: f, nearest };
}

// 1D squared distance transform of a sampled function (lower envelope of parabolas), with argmin.
function edt1d(f: Float64Array, n: number, d: Float64Array, arg: Int32Array) {
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    arg[q] = v[k];
  }
}

// numpy.percentile with linear interpolation (the default).
export function percentile(values: Float64Array | number[], p: number): number {
  const a = Array.from(values).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const pos = ((a.length - 1) * p) / 100;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export function count(m: Mask) {
  let c = 0;
  for (let i = 0; i < m.length; i++) c += m[i];
  return c;
}
