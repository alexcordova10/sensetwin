/*
  Step 3: apply the user's editor fixes (port of floorplan_tool/corrections.py).
  Edits are saved as POINTS (a pixel inside the space), never region ids: ids change whenever the segmentation
  settings change, so an id-based edit could silently hit the wrong room.
*/
import type { Labels } from "./grid";
import type { LabelMap } from "./segment";

export type Corrections = {
  carve?: { from_at?: [number, number]; from?: number; box: [number, number, number, number]; name: string; type: string }[];
  merge?: [number, number][];
  labels?: Record<string, { name?: string; type?: string }>;
  delete?: number[];
  labels_at?: { x: number; y: number; name: string; type: string }[];
  delete_at?: [number, number][];
  merge_at?: [[number, number], [number, number]][];
  doors_at?: [[number, number], [number, number]][];
};

export function applyCorrections(lab: Labels, W: number, labels: LabelMap, corr: Corrections): { lab: Labels; labels: LabelMap } {
  lab = lab.slice();
  labels = { ...labels };
  let nxt = 0;
  for (let i = 0; i < lab.length; i++) if (lab[i] > nxt) nxt = lab[i];
  nxt += 1;
  const at = (x: number, y: number) => lab[Math.trunc(y) * W + Math.trunc(x)];
  const replaceAll = (from: number, to: number) => {
    for (let i = 0; i < lab.length; i++) if (lab[i] === from) lab[i] = to;
  };
  for (const c0 of corr.carve ?? []) {
    const from = c0.from_at ? at(c0.from_at[0], c0.from_at[1]) : c0.from!;
    const [x0, y0, x1, y1] = c0.box;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (lab[y * W + x] === from) lab[y * W + x] = nxt;
    labels[String(nxt)] = { name: c0.name, type: c0.type, labeled: true, confidence: 1.0 };
    nxt++;
  }
  for (const [a, b] of corr.merge ?? []) {
    replaceAll(b, a);
    delete labels[String(b)];
  }
  for (const [pa, pb] of corr.merge_at ?? []) {
    const a = at(pa[0], pa[1]), b = at(pb[0], pb[1]);
    if (a && b && a !== b) {
      replaceAll(b, a);
      delete labels[String(b)];
    }
  }
  for (const rid of corr.delete ?? []) {
    replaceAll(rid, 0);
    delete labels[String(rid)];
  }
  for (const [x, y] of corr.delete_at ?? []) {
    const rid = at(x, y);
    if (rid) {
      replaceAll(rid, 0);
      delete labels[String(rid)];
    }
  }
  for (const v of corr.labels_at ?? []) {
    const rid = at(v.x, v.y);
    if (rid) labels[String(rid)] = { name: v.name, type: v.type, labeled: true, confidence: 1.0 };
  }
  for (const [k, v] of Object.entries(corr.labels ?? {})) {
    labels[k] = { ...(labels[k] ?? {}), ...v, labeled: true, confidence: 1.0 } as LabelMap[string];
  }
  return { lab, labels };
}

// Point labels are re-applied after spaces are split (a split can create the space a point names).
export function reapplyPointLabels(lab: Labels, W: number, labels: LabelMap, corr: Corrections): LabelMap {
  for (const v of corr.labels_at ?? []) {
    const rid = lab[Math.trunc(v.y) * W + Math.trunc(v.x)];
    if (rid) labels[String(rid)] = { ...(labels[String(rid)] ?? {}), name: v.name, type: v.type, labeled: true, confidence: 1.0 };
  }
  return labels;
}
