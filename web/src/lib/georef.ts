/*
  Georeferencing: place the floor plan on the real building.
  The user clicks 3 points on the plan and the same 3 points on the map (building corners work well).
  From those pairs we solve an AFFINE transform (scale + rotation + shear + shift):
      lng = a*x + b*y + c,   lat = d*x + e*y + f
  Three pairs give exactly 6 equations for the 6 unknowns. With more pairs we use least squares.
  This also gives the REAL scale (metres per pixel), replacing the assumption "a classroom is about 70 m²".
*/

export type Pair = { px: [number, number]; lnglat: [number, number] };
export type Affine = [number, number, number, number, number, number]; // a b c d e f

// Solve the 3x3 linear system M v = r (Gaussian elimination with partial pivoting).
function solve3(M: number[][], r: number[]): number[] {
  const A = M.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let i = c + 1; i < 3; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error("Points are in a line: pick 3 points that form a triangle.");
    [A[c], A[p]] = [A[p], A[c]];
    for (let i = c + 1; i < 3; i++) {
      const k = A[i][c] / A[c][c];
      for (let j = c; j < 4; j++) A[i][j] -= k * A[c][j];
    }
  }
  const v = [0, 0, 0];
  // back-substitution: v[i] = (r_i - sum_{j>i} A[i][j] v[j]) / A[i][i]
  for (let i = 2; i >= 0; i--) {
    let s = A[i][3];
    for (let j = i + 1; j < 3; j++) s -= A[i][j] * v[j];
    v[i] = s / A[i][i];
  }
  return v;
}

// Least-squares affine fit (normal equations); exact for 3 non-collinear pairs.
export function fitAffine(pairs: Pair[]): Affine {
  if (pairs.length < 3) throw new Error("Need at least 3 point pairs.");
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rx = [0, 0, 0], ry = [0, 0, 0];
  for (const { px: [x, y], lnglat: [lng, lat] } of pairs) {
    const v = [x, y, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[i][j] += v[i] * v[j];
      rx[i] += v[i] * lng;
      ry[i] += v[i] * lat;
    }
  }
  const [a, b, c] = solve3(M, rx);
  const [d, e, f] = solve3(M, ry);
  return [a, b, c, d, e, f];
}

export const applyAffine = (A: Affine, x: number, y: number): [number, number] => [A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]];

// Metres per plan pixel from the affine (geometric mean of the two axes; near-uniform for real plans).
export function metresPerPixel(A: Affine, refLat: number): number {
  const mLng = 111320 * Math.cos((refLat * Math.PI) / 180), mLat = 110540;
  const sx = Math.hypot(A[0] * mLng, A[3] * mLat); // length of one pixel step in x, in metres
  const sy = Math.hypot(A[1] * mLng, A[4] * mLat);
  return Math.sqrt(sx * sy);
}

// Worst error (metres) when mapping the pairs: shows the user how well their clicks agree.
export function residualMetres(A: Affine, pairs: Pair[]): number {
  let worst = 0;
  for (const p of pairs) {
    const [lng, lat] = applyAffine(A, ...p.px);
    const dx = (lng - p.lnglat[0]) * 111320 * Math.cos((p.lnglat[1] * Math.PI) / 180), dy = (lat - p.lnglat[1]) * 110540;
    worst = Math.max(worst, Math.hypot(dx, dy));
  }
  return worst;
}

// Convert a room outline (plan pixels) to a GeoJSON polygon ring.
export function polygonToLngLat(A: Affine, poly: [number, number][]): [number, number][] {
  const ring = poly.map(([x, y]) => applyAffine(A, x, y));
  if (ring.length && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1])) ring.push(ring[0]);
  return ring;
}
