/*
  Floor Plan Reader (AI): Claude reads the printed labels on the plan.
  - We draw a NUMBERED overlay of the spaces computer vision found. Claude only names/types those numbers;
    it never draws shapes (shapes come from computer vision).
  - Big plans are split into tiles (2x2), each sent with a small whole-plan thumbnail for context, and
    the requests run in parallel. Each space belongs to the tile containing its centre.
  - Images are shrunk to <= 1600 px (enough to read labels) and sent as JPEG.
  - Answers are cached in this browser by a fingerprint of the image, so re-importing the same plan is instant.
  The plan image leaves the device only for this one call (through our server, which keeps nothing).
*/
import { get, set } from "idb-keyval";
import { z } from "zod";
import { callClaude } from "../api";
import { ROOM_TYPES } from "./labels";
import type { Region } from "./segment";

export const ClaudeRegion = z.object({
  id: z.number().int(),
  name: z.string().max(120),
  type: z.enum(ROOM_TYPES),
  label_visible: z.boolean(),
  confidence: z.number().min(0).max(1),
  merged: z.boolean(),
});
export type ClaudeRegion = z.infer<typeof ClaudeRegion>;
const Result = z.object({ regions: z.array(ClaudeRegion) });

const MAX_SIDE = 1600;
const THUMB_SIDE = 700;

// Colors for the numbered overlay: fixed pseudo-random sequence (seeded), so the same plan always looks the same.
function regionColor(i: number): [number, number, number] {
  let s = (i * 2654435761) >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0), 60 + (s % 196));
  return [r(), r(), r()];
}

// The image Claude sees: plan with each space tinted and its number written at its centre.
export function drawOverlay(plan: ImageData, lab: Int32Array, regions: Region[]): HTMLCanvasElement {
  const { width: W, height: H } = plan;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  const img = new ImageData(new Uint8ClampedArray(plan.data), W, H);
  const colors = new Map(regions.map((r) => [r.id, regionColor(r.id)]));
  for (let i = 0; i < lab.length; i++) {
    const col = colors.get(lab[i]);
    if (!col) continue;
    img.data[4 * i] = (img.data[4 * i] + col[0]) >> 1;
    img.data[4 * i + 1] = (img.data[4 * i + 1] + col[1]) >> 1;
    img.data[4 * i + 2] = (img.data[4 * i + 2] + col[2]) >> 1;
  }
  ctx.putImageData(img, 0, 0);
  ctx.font = `bold ${Math.max(11, Math.round(W / 130))}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const r of regions) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#000";
    ctx.strokeText(String(r.id), r.cx, r.cy);
    ctx.fillStyle = "#fff";
    ctx.fillText(String(r.id), r.cx, r.cy);
  }
  return c;
}

function toJpegB64(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, maxSide: number): string {
  const s = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * s);
  c.height = Math.round(sh * s);
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export async function imageFingerprint(plan: ImageData): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", plan.data.buffer as ArrayBuffer);
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type LabelOutcome =
  | { kind: "ai"; regions: ClaudeRegion[]; cached: boolean; tiles: number; ms: number }
  | { kind: "demo"; reason: string }
  | { kind: "error"; message: string };

/*
  Ask Claude for labels. tiles: 1 = whole plan in one request; 4 = 2x2 tiles in parallel (default for plans
  with many spaces). Results are merged; any id missing from the answer simply keeps its provisional label.
*/
export async function readLabels(plan: ImageData, lab: Int32Array, regions: Region[], opts: { tiles?: 1 | 4; segKey?: string } = {}): Promise<LabelOutcome> {
  const t0 = performance.now();
  const tiles = opts.tiles ?? (regions.length > 60 ? 4 : 1);
  const key = `labels:${await imageFingerprint(plan)}:${opts.segKey ?? "v1"}:${tiles}`;
  try {
    const hit = await get<ClaudeRegion[]>(key);
    if (hit) return { kind: "ai", regions: hit, cached: true, tiles, ms: Math.round(performance.now() - t0) };
  } catch {
    /* storage unavailable: just don't cache */
  }

  const W = plan.width, H = plan.height;
  const planCanvas = document.createElement("canvas");
  planCanvas.width = W;
  planCanvas.height = H;
  planCanvas.getContext("2d")!.putImageData(plan, 0, 0);
  const overlay = drawOverlay(plan, lab, regions);

  type Req = { images: { role: string; media_type: "image/jpeg"; data: string }[]; ids: number[] };
  const reqs: Req[] = [];
  if (tiles === 1) {
    reqs.push({
      images: [
        { role: "plan", media_type: "image/jpeg", data: toJpegB64(planCanvas, 0, 0, W, H, MAX_SIDE) },
        { role: "overlay", media_type: "image/jpeg", data: toJpegB64(overlay, 0, 0, W, H, MAX_SIDE) },
      ],
      ids: regions.map((r) => r.id),
    });
  } else {
    const thumb = toJpegB64(planCanvas, 0, 0, W, H, THUMB_SIDE);
    const pad = Math.round(Math.min(W, H) * 0.06); // overlap so labels near a tile edge stay readable
    for (const [tx, ty] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const x0 = (tx * W) / 2, y0 = (ty * H) / 2;
      const ids = regions.filter((r) => r.cx >= x0 && r.cx < x0 + W / 2 && r.cy >= y0 && r.cy < y0 + H / 2).map((r) => r.id);
      if (!ids.length) continue;
      const sx = Math.max(0, x0 - pad), sy = Math.max(0, y0 - pad);
      const sw = Math.min(W - sx, W / 2 + 2 * pad), sh = Math.min(H - sy, H / 2 + 2 * pad);
      reqs.push({
        images: [
          { role: "thumbnail", media_type: "image/jpeg", data: thumb },
          { role: "tile_plan", media_type: "image/jpeg", data: toJpegB64(planCanvas, sx, sy, sw, sh, MAX_SIDE) },
          { role: "tile_overlay", media_type: "image/jpeg", data: toJpegB64(overlay, sx, sy, sw, sh, MAX_SIDE) },
        ],
        ids,
      });
    }
  }

  const outs = await Promise.all(reqs.map((p) => callClaude<{ regions: unknown }>("floorplan", p)));
  const demo = outs.find((o) => o.kind === "demo");
  if (demo && demo.kind === "demo") return { kind: "demo", reason: demo.reason };
  const err = outs.find((o) => o.kind === "error");
  if (err && err.kind === "error") return { kind: "error", message: err.message };
  const merged: ClaudeRegion[] = [];
  outs.forEach((o, i) => {
    if (o.kind !== "ai") return;
    const parsed = Result.safeParse(o.data);
    if (!parsed.success) return;
    const allowed = new Set(reqs[i].ids);
    for (const r of parsed.data.regions) if (allowed.has(r.id)) merged.push(r);
  });
  try {
    await set(key, merged);
  } catch {
    /* ignore */
  }
  return { kind: "ai", regions: merged, cached: false, tiles, ms: Math.round(performance.now() - t0) };
}
