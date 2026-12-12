/*
  Floor plan -> digital twin pipeline (runs in a Web Worker in the app, or in Node for tests).

  Stages and what the user sees:
    1. spaces      find spaces with computer vision (shown immediately, target <= 2 s)
    2. provisional room types guessed from size + shape, so the twin is usable while Claude reads labels (<= 8 s)
    3. repairs     editor corrections, hallway recovery, text holes, slivers, faint-wall splits
    4. network     doorways, walking network, routing grid, reachability
  When Claude's labels (or the user's edits) arrive, only stages 3-4 re-run: segmentation is reused.
  Every stage is timed with performance.mark/measure and reported for the "How this twin was built" panel.
*/
import type { CV } from "./cvutil";
import { applyCorrections, reapplyPointLabels, type Corrections } from "./corrections";
import { corridorShapes, estimateScale, guessBySize } from "./labels";
import { buildNetwork, HALL, type Network } from "./network";
import { extendHallways, fillTextHoles, grayAndColored, mergeSlivers, regions, segment, splitByFaintWalls, type LabelMap, type Region, type RGBA } from "./segment";
import type { Labels } from "./grid";

export type Spaces = { W: number; H: number; lab: Labels; regions: Region[]; scale: number; gray: Uint8Array; colored: Uint8Array };
export type Twin = { W: number; H: number; lab: Labels; labels: LabelMap; network: Network; scale: number; provisional: boolean; corridorIds: number[]; repairs: { grown: number; slivers: number; splits: number } };
export type Timings = Record<string, number>;

function timed<T>(timings: Timings, name: string, fn: () => T): T {
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    timings[name] = Math.round(performance.now() - t0);
    try {
      performance.mark(`twin:${name}:end`);
    } catch {
      /* marks are optional (older runtimes) */
    }
  }
}

// Stage 1: spaces.
export function findSpaces(cv: CV, img: RGBA, timings: Timings): Spaces {
  const W = img.width, H = img.height;
  const { gray, colored } = timed(timings, "grayscale", () => grayAndColored(cv, img));
  const { lab } = timed(timings, "find spaces", () => segment(cv, gray, colored, W, H));
  const regs = regions(lab, W, H);
  return { W, H, lab, regions: regs, scale: estimateScale(regs), gray, colored };
}

/*
  Stage 2: provisional labels from computer vision only (no AI). Size guess, plus:
  - long, narrow unlabeled spaces = hallway pieces (corridorShapes)
  - the main hallway = the space that borders the most other spaces across a wall (corridors touch every room
    along them; a big cafeteria or gym touches only a few). Marked provisional; Claude's labels or the user
    replace it. (Not "the largest space": on the test plan the cafeteria is bigger than the hallway.)
*/
export function provisionalLabels(cv: CV, s: Spaces): LabelMap {
  const labs = guessBySize(s.regions, s.scale);
  corridorShapes(cv, s.lab, s.W, s.H, labs, s.scale);
  if (s.regions.length) {
    const nb = neighbourCounts(s.lab, s.W, s.H, Math.max(5, Math.round(s.W / 175)) * 2 + 4);
    const best = s.regions.reduce((a, b) => ((nb.get(b.id) ?? 0) > (nb.get(a.id) ?? 0) ? b : a));
    labs[String(best.id)] = { name: "Main hallway (guessed)", type: "hallway", labeled: false, confidence: 0.3, auto: "most-neighbours" };
  }
  return labs;
}

// For each space, how many different spaces lie across a wall (gap of background <= maxGap px), scanning rows and columns.
export function neighbourCounts(lab: Labels, W: number, H: number, maxGap: number): Map<number, number> {
  const pairs = new Map<number, Set<number>>();
  const add = (a: number, b: number) => {
    if (a === b) return;
    if (!pairs.has(a)) pairs.set(a, new Set());
    if (!pairs.has(b)) pairs.set(b, new Set());
    pairs.get(a)!.add(b);
    pairs.get(b)!.add(a);
  };
  const scan = (len: number, lines: number, at: (line: number, k: number) => number) => {
    for (let l = 0; l < lines; l++) {
      let last = 0, gap = 0;
      for (let k = 0; k < len; k++) {
        const v = at(l, k);
        if (v) {
          if (last && v !== last && gap <= maxGap) add(last, v);
          last = v;
          gap = 0;
        } else gap++;
      }
    }
  };
  scan(W, H, (y, x) => lab[y * W + x]);
  scan(H, W, (x, y) => lab[y * W + x]);
  return new Map([...pairs].map(([k, v]) => [k, v.size]));
}

// Stages 3-4: repairs + network, from given labels (Claude's, provisional, or user-edited) and corrections.
export function buildTwin(cv: CV, s: Spaces, labels: LabelMap, corr: Corrections, timings: Timings, provisional = false, prof?: Record<string, number>): Twin {
  const { W, H } = s;
  let { lab, labels: labs } = timed(timings, "apply edits", () => applyCorrections(s.lab, W, { ...labels }, corr));
  const corridorIds = timed(timings, "hallway shapes", () => corridorShapes(cv, lab, W, H, labs, s.scale));
  const hallIds = new Set(Object.entries(labs).filter(([, v]) => HALL.has(v.type)).map(([k]) => Number(k)));
  let grown = 0;
  ({ lab, grown } = timed(timings, "recover narrow hallways", () => extendHallways(cv, s.gray, s.colored, lab, W, H, hallIds)));
  const skip = new Set(Object.entries(labs).filter(([, v]) => ["hallway", "lobby", "outdoor"].includes(v.type)).map(([k]) => Number(k)));
  timed(timings, "fill text holes", () => fillTextHoles(lab, W, H, skip));
  const slivers = timed(timings, "merge slivers", () => mergeSlivers(lab, W, H, labs, s.scale));
  const splits = timed(timings, "split faint walls", () => splitByFaintWalls(cv, s.gray, lab, W, H, labs, s.scale));
  labs = reapplyPointLabels(lab, W, labs, corr);
  const network = timed(timings, "doorways + network", () => buildNetwork(cv, lab, W, H, labs, s.scale, { extraDoors: corr.doors_at, prof }));
  return { W, H, lab, labels: labs, network, scale: s.scale, provisional, corridorIds, repairs: { grown, slivers, splits } };
}

// Merge Claude's region labels (by id of the stage-1 segmentation) into a label map.
// Sanity check by geometry (a lesson like the reference's corridor typing): a space typed as a normal room but far
// bigger than a classroom can't be one (on TJ, the whole hallway system was read as "65, classroom" because the
// printed 65 sat near its number). Then we keep the computer-vision type and flag it for the user to check.
const ROOM_LIKE = new Set(["classroom", "lab", "office", "restroom", "storage", "stairs"]);
export function mergeClaudeLabels(
  base: LabelMap,
  claude: { id: number; name: string; type: string; label_visible: boolean; confidence: number; merged: boolean }[],
  regions?: Region[],
  scale?: number,
): LabelMap {
  const out = { ...base };
  const area = new Map((regions ?? []).map((r) => [r.id, r.area_px]));
  const classroomPx = scale ? 70 / scale : Infinity; // ~70 m2 classroom in pixels
  for (const r of claude) {
    const prev = out[String(r.id)];
    const tooBig = ROOM_LIKE.has(r.type) && (area.get(r.id) ?? 0) > 4 * classroomPx;
    if (tooBig) {
      out[String(r.id)] = { ...prev, source: "claude+check", claude_said: `${r.name} (${r.type})`, flag: "Claude and size disagree: please check", confidence: 0.3 };
      continue;
    }
    out[String(r.id)] = {
      ...prev,
      name: r.name && r.label_visible ? r.name : `${r.type.charAt(0).toUpperCase()}${r.type.slice(1)} (#${r.id})`,
      type: r.type,
      labeled: r.label_visible,
      confidence: r.confidence,
      merged: r.merged,
      source: "claude",
    };
  }
  return out;
}
