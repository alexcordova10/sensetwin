/*
  OpenCV.js helpers. OpenCV.js is the same C++ library as Python's cv2, compiled to WebAssembly, so these
  calls give the same results as the reference. We copy data in and out of OpenCV "Mats" as typed arrays and
  always free Mats (.delete()) because WebAssembly memory isn't garbage-collected.
*/

// The OpenCV.js module object (typed loosely: its TypeScript types are huge and incomplete).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

/*
  OpenCV.js (~10 MB) is loaded by whoever runs the pipeline (the floor-plan web worker, or a test) and passed in
  as { cv }. Its Emscripten module object has its own .then(), so it must NEVER be returned from a promise or an
  async function: JavaScript would treat it as a promise. Always wrap it: { cv }.
*/
export function waitForCV(mod: unknown): Promise<{ cv: CV }> {
  const m = ((mod as { default?: unknown })?.default ?? mod) as CV;
  return new Promise((res) => {
    if (m.Mat && m.getStructuringElement) return res({ cv: m });
    // Emscripten's own "ready" hook: Module.then(cb) calls cb(Module) once WebAssembly has started.
    if (typeof m.then === "function") return m.then((ready: CV) => res({ cv: ready }));
    m.onRuntimeInitialized = () => res({ cv: m });
  });
}

export function matU8(cv: CV, data: Uint8Array, W: number, H: number) {
  const m = new cv.Mat(H, W, cv.CV_8UC1);
  m.data.set(data);
  return m;
}

export function u8(m: { data: Uint8Array }): Uint8Array {
  return new Uint8Array(m.data);
}

// Run fn with temporary Mats and always free them, even if fn throws.
export function withMats<T>(fn: (track: <M extends { delete(): void }>(m: M) => M) => T): T {
  const mats: { delete(): void }[] = [];
  const track = <M extends { delete(): void }>(m: M) => {
    mats.push(m);
    return m;
  };
  try {
    return fn(track);
  } finally {
    for (const m of mats) m.delete();
  }
}

export function dilate(cv: CV, mask: Uint8Array, W: number, H: number, shape: "rect" | "ellipse", k: number): Uint8Array {
  // Large ellipse dilations are slow in OpenCV.js (no SIMD): use the exact row-run version (same output).
  if (shape === "ellipse" && k > 9) return dilateByRuns(mask, W, H, ellipseRuns(cv, k));
  return withMats((t) => {
    const src = t(matU8(cv, mask, W, H));
    const dst = t(new cv.Mat());
    const kernel = t(cv.getStructuringElement(shape === "rect" ? cv.MORPH_RECT : cv.MORPH_ELLIPSE, new cv.Size(k, k)));
    cv.dilate(src, dst, kernel);
    return u8(dst);
  });
}

export function closeMorph(cv: CV, mask: Uint8Array, W: number, H: number, k: number): Uint8Array {
  return withMats((t) => {
    const src = t(matU8(cv, mask, W, H));
    const dst = t(new cv.Mat());
    const kernel = t(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)));
    cv.morphologyEx(src, dst, cv.MORPH_CLOSE, kernel);
    return u8(dst);
  });
}

// Exact Euclidean distance to the nearest ZERO pixel (cv2.distanceTransform DIST_L2, DIST_MASK_PRECISE).
export function distanceToZero(cv: CV, mask: Uint8Array, W: number, H: number, precise = true): Float32Array {
  return withMats((t) => {
    const src = t(matU8(cv, mask, W, H));
    const dst = t(new cv.Mat());
    cv.distanceTransform(src, dst, cv.DIST_L2, precise ? cv.DIST_MASK_PRECISE : 3);
    return new Float32Array(dst.data32F);
  });
}

/*
  SPEED (identical output): binary dilation by a structuring element = OR, over each row of the element, of a
  horizontal "any pixel within [x+lo, x+hi]" test on the source row shifted by that row's offset. Row prefix sums
  answer each test in O(1), so a 45x45 ellipse costs ~45 lookups per pixel instead of ~1600.
  Runs are read from OpenCV's own getStructuringElement, so the shape is exactly the same as cv2's.
*/
export function ellipseRuns(cv: CV, k: number): { dy: number; lo: number; hi: number }[] {
  return withMats((t) => {
    const se = t(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)));
    const a = Math.floor(k / 2);
    const runs: { dy: number; lo: number; hi: number }[] = [];
    for (let r = 0; r < k; r++) {
      let lo = -1, hi = -1;
      for (let c = 0; c < k; c++) if (se.data[r * k + c]) {
        if (lo < 0) lo = c;
        hi = c;
      }
      if (lo >= 0) runs.push({ dy: r - a, lo: lo - a, hi: hi - a });
    }
    return runs;
  });
}

export function dilateByRuns(mask: Uint8Array, W: number, H: number, runs: { dy: number; lo: number; hi: number }[]): Uint8Array {
  const pre = new Int32Array((W + 1) * H); // pre[y*(W+1) + x] = count of set pixels in row y before x
  for (let y = 0; y < H; y++) {
    let c = 0;
    const o = y * (W + 1), r = y * W;
    for (let x = 0; x < W; x++) {
      pre[o + x] = c;
      c += mask[r + x];
    }
    pre[o + W] = c;
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const orow = y * W;
    for (const { dy, lo, hi } of runs) {
      const sy = y + dy;
      if (sy < 0 || sy >= H) continue;
      const o = sy * (W + 1);
      for (let x = 0; x < W; x++) {
        if (out[orow + x]) continue;
        const a = Math.max(0, x + lo), b = Math.min(W - 1, x + hi);
        if (a <= b && pre[o + b + 1] - pre[o + a] > 0) out[orow + x] = 1;
      }
    }
  }
  return out;
}
