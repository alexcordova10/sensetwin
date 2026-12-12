import { describe, expect, it } from "vitest";
import { dilateByRuns, ellipseRuns, withMats, matU8, u8 } from "../../../web/src/lib/floorplan/cvutil";
import { loadCV } from "./helpers";

// The fast row-run dilation must give EXACTLY the same pixels as OpenCV's own cv.dilate (identical-output rule).
describe("fast ellipse dilation = cv.dilate", () => {
  it.each([11, 15, 39, 45, 51])("ellipse %i on random masks", async (k) => {
    const { cv } = await loadCV();
    let seed = k;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (const [W, H, p] of [[157, 93, 0.01], [300, 211, 0.002], [64, 64, 0.2]] as const) {
      const m = new Uint8Array(W * H);
      for (let i = 0; i < m.length; i++) m[i] = rnd() < p ? 1 : 0;
      const ref = withMats((t) => {
        const src = t(matU8(cv, m, W, H)), dst = t(new cv.Mat());
        const se = t(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)));
        cv.dilate(src, dst, se);
        return u8(dst);
      });
      expect(Buffer.from(dilateByRuns(m, W, H, ellipseRuns(cv, k))).equals(Buffer.from(ref))).toBe(true);
    }
  });
});
