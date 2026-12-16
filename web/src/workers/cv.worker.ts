/// <reference lib="webworker" />
/*
  Floor plan computer vision, off the main thread so the page never freezes.
  Messages in:
    { type: "segment", id, image: ImageData, corners?: [x,y][4], maxWidth? }  -> straighten/resize, find spaces
    { type: "build", id, labels, corrections, provisional }                   -> repairs + doorways + network
  The worker keeps the last segmentation, so "build" (after Claude's labels or an edit) never re-runs stage 1.
  Big arrays are sent back as transferable buffers (no copying).
*/
import "./opencv-wasm"; // must come first: makes OpenCV load its WebAssembly from a separate, cacheable file
import cvModule from "opencv-official"; // official OpenCV.js build, vendored in web/vendor/opencv
import { waitForCV, withMats, type CV } from "../lib/floorplan/cvutil";
import { buildTwin, findSpaces, provisionalLabels, type Spaces } from "../lib/floorplan/pipeline";
import { flattenLighting } from "../lib/floorplan/segment";
import type { Corrections } from "../lib/floorplan/corrections";
import type { LabelMap, RGBA } from "../lib/floorplan/segment";

let cv: CV | null = null;
let spaces: Spaces | null = null;
let plan: RGBA | null = null;

const ready = waitForCV(cvModule).then((r) => {
  cv = r.cv;
});

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  try {
    await ready;
    if (msg.type === "segment") {
      const timings: Record<string, number> = {};
      const t0 = performance.now();
      plan = prepare(cv, msg.image as ImageData, msg.corners, msg.maxWidth ?? 2000);
      timings["straighten + resize"] = Math.round(performance.now() - t0);
      const t1 = performance.now();
      const flat = flattenLighting(cv, plan);
      plan = flat.img;
      timings[flat.flattened ? "flatten uneven lighting" : "lighting check (even)"] = Math.round(performance.now() - t1);
      spaces = findSpaces(cv, plan, timings);
      const provisional = provisionalLabels(cv, spaces);
      const lab = spaces.lab.slice();
      const planCopy = new Uint8ClampedArray(plan.data);
      post({ id: msg.id, type: "spaces", W: spaces.W, H: spaces.H, lab, regions: spaces.regions, scale: spaces.scale, provisional, plan: planCopy, timings }, [lab.buffer, planCopy.buffer]);
    } else if (msg.type === "build") {
      if (!spaces) throw new Error("No floor plan loaded yet.");
      const timings: Record<string, number> = {};
      const twin = buildTwin(cv, spaces, msg.labels as LabelMap, (msg.corrections ?? {}) as Corrections, timings, Boolean(msg.provisional));
      const n = twin.network;
      post(
        { id: msg.id, type: "twin", twin: { ...twin, network: { ...n } }, timings },
        [twin.lab.buffer, n.grid.buffer, n.disp.buffer, n.width.buffer],
      );
    }
  } catch (err) {
    post({ id: msg.id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

function post(data: unknown, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(data, transfer);
}

/*
  Straighten a phone photo from 4 clicked corners (perspective warp, like the reference's segment.straighten),
  and shrink very large images (INTER_AREA) so the tuned parameters (kernel ≈ width/175) still apply.
*/
function prepare(cv: CV, img: ImageData, corners: [number, number][] | undefined, maxWidth: number): RGBA {
  return withMats((t) => {
    let src = t(cv.matFromImageData(img));
    if (corners && corners.length === 4) {
      const [tl, tr, br, bl] = corners;
      const w = Math.min(maxWidth, img.width);
      const h = Math.round((w * Math.hypot(bl[0] - tl[0], bl[1] - tl[1])) / Math.max(Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), 1));
      const from = t(cv.matFromArray(4, 1, cv.CV_32FC2, [tl, tr, br, bl].flat()));
      const to = t(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]));
      const M = t(cv.getPerspectiveTransform(from, to));
      const out = t(new cv.Mat());
      cv.warpPerspective(src, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
      src = out;
    } else if (img.width > maxWidth * 1.05) {
      const s = maxWidth / img.width;
      const out = t(new cv.Mat());
      cv.resize(src, out, new cv.Size(0, 0), s, s, cv.INTER_AREA);
      src = out;
    }
    return { data: new Uint8ClampedArray(src.data), width: src.cols, height: src.rows };
  });
}
