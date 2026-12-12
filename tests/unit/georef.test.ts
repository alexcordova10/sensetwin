import { describe, expect, it } from "vitest";
import { applyAffine, fitAffine, metresPerPixel, residualMetres, type Affine } from "../../web/src/lib/georef";

describe("georeferencing (affine from point pairs)", () => {
  // A known transform: 0.1 m per pixel, rotated 20 degrees, near TJ.
  const lat0 = 38.8184, lng0 = -77.1688, mpp = 0.1, th = (20 * Math.PI) / 180;
  const mLng = 111320 * Math.cos((lat0 * Math.PI) / 180), mLat = 110540;
  const truth: Affine = [(mpp * Math.cos(th)) / mLng, (-mpp * Math.sin(th)) / mLng, lng0, (-mpp * Math.sin(th)) / mLat, (-mpp * Math.cos(th)) / mLat, lat0];
  const pairs = [[100, 100], [1500, 120], [800, 1100]].map(([x, y]) => ({ px: [x, y] as [number, number], lnglat: applyAffine(truth, x, y) }));

  it("recovers the exact transform from 3 pairs", () => {
    const A = fitAffine(pairs);
    A.forEach((v, i) => expect(v).toBeCloseTo(truth[i], 12));
    expect(residualMetres(A, pairs)).toBeLessThan(1e-6);
  });
  it("gives the real scale in metres per pixel", () => {
    expect(metresPerPixel(fitAffine(pairs), lat0)).toBeCloseTo(0.1, 4);
  });
  it("refuses 3 points in a line", () => {
    const line = [0, 1, 2].map((i) => ({ px: [i * 100, i * 100] as [number, number], lnglat: [lng0 + i * 1e-4, lat0 + i * 1e-4] as [number, number] }));
    expect(() => fitAffine(line)).toThrow(/in a line/);
  });
});
