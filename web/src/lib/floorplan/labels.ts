/*
  Step 2 helpers (port of floorplan_tool/labels.py, non-AI parts):
  - guessBySize: provisional room types from size alone (used before/without Claude's labels)
  - estimateScale: assumed scale (median mid-sized space = a ~70 m² classroom) until georeferencing gives the real one
  - corridorShapes: unlabeled long, narrow spaces are hallway pieces (printed names / door lines cut them off).
    Lesson: do NOT relabel thin/branchy spaces wholesale (that turned 33 spaces, incl. real classrooms, into hallways).
*/
import { withMats, type CV } from "./cvutil";
import { findObjects, type Labels } from "./grid";
import type { LabelMap, Region } from "./segment";

export const ROOM_TYPES = [
  "classroom", "lab", "office", "hallway", "lobby", "cafeteria", "gym", "gym_small", "auditorium",
  "library", "restroom", "stairs", "storage", "mechanical", "outdoor", "other", "unknown",
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export function guessBySize(regs: Region[], m2PerPx: number, hallwayIds: Set<number> = new Set()): LabelMap {
  const out: LabelMap = {};
  for (const r of regs) {
    const m2 = r.area_px * m2PerPx;
    const t = hallwayIds.has(r.id) ? "hallway" : m2 < 40 ? "office" : m2 < 300 ? "classroom" : "unknown";
    out[String(r.id)] = { name: `${t.charAt(0).toUpperCase()}${t.slice(1)} (#${r.id})`, type: t, labeled: false, confidence: 0.3 };
  }
  return out;
}

export function estimateScale(regs: Region[], classroomM2 = 70): number {
  const a = regs.map((r) => r.area_px).sort((x, y) => x - y);
  const lo = a[Math.floor(a.length / 4)], hi = a[Math.floor((3 * a.length) / 4)];
  let mid = a.filter((x) => lo <= x && x <= hi);
  if (!mid.length) mid = a;
  return classroomM2 / mid[Math.floor(mid.length / 2)];
}

export function corridorShapes(cv: CV, lab: Labels, W: number, H: number, labs: LabelMap, m2PerPx: number, maxWidthM = 4.0, minAspect = 3.0): number[] {
  const mPerPx = Math.sqrt(m2PerPx);
  const changed: number[] = [];
  const objs = findObjects(lab, W, H);
  for (const k of Object.keys(labs)) {
    const v = labs[k];
    if (v.labeled || ["hallway", "lobby", "outdoor"].includes(v.type)) continue;
    const sl = objs[Number(k) - 1];
    if (!sl) continue;
    const w = sl.x1 - sl.x0 + 2, h = sl.y1 - sl.y0 + 2; // padded by 1 px like np.pad(..., 1)
    const m = new Uint8Array(w * h);
    let mSum = 0;
    for (let y = sl.y0; y < sl.y1; y++) for (let x = sl.x0; x < sl.x1; x++) {
      if (lab[y * W + x] === Number(k)) {
        m[(y - sl.y0 + 1) * w + (x - sl.x0 + 1)] = 1;
        mSum++;
      }
    }
    if (mSum < 30) continue;
    const rect = withMats((t) => {
      const src = t(new cv.Mat(h, w, cv.CV_8UC1));
      src.data.set(m);
      const contours = t(new cv.MatVector());
      const hier = t(new cv.Mat());
      cv.findContours(src, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let best = -1, bestA = -1;
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        const a = cv.contourArea(c);
        if (a > bestA) (bestA = a), (best = i);
        c.delete();
      }
      const c = contours.get(best);
      const r = cv.minAreaRect(c);
      c.delete();
      return r as { size: { width: number; height: number } };
    });
    const [short, long] = [rect.size.width, rect.size.height].sort((a, b) => a - b);
    const fill = mSum / Math.max(rect.size.width * rect.size.height, 1);
    if (short * mPerPx <= maxWidthM && long / Math.max(short, 1) >= minAspect && fill > 0.5) {
      labs[k] = { ...v, name: `Hallway segment (#${k})`, type: "hallway", labeled: false, auto: "corridor-shape" };
      changed.push(Number(k));
    }
  }
  return changed;
}
