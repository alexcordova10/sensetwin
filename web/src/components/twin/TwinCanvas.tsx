import { useEffect, useRef, type MouseEvent } from "react";
import { DOOR, type Spot } from "../../lib/twin/model";
import { LOAD_COLORS } from "../../lib/schools";

/*
  2D twin map: the floor plan with every room and hallway spot colored by Sensory Load (plasma: deep purple = calm,
  bright yellow = overwhelming), routes on top. Clicks are reported as a grid cell index (half-resolution).
*/

const RGB = LOAD_COLORS.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
const loadRGB = (v: number) => RGB[Math.max(0, Math.min(7, Math.floor(v / 12.5)))];
export const ROUTE_COLORS = { calm: "#15131a", short: "#4f5a5f", alts: ["#b5651d", "#2f7f6f"], ghost: "rgba(21,19,26,0.28)" };

export type Paths = { calm?: number[]; short?: number[]; alts?: number[][]; ghost?: number[] | null };
// Labeled pins drawn on top (start, destination, the staircase a route takes, other stairs).
export type Marker = { x: number; y: number; glyph: string; label?: string; color: string; big?: boolean };

export default function TwinCanvas({
  plan, W, H, lab, roomI, roomSLI, grid, cells, gw, f, paths, spots, selected, zoom = 1, onCell, label, markers = [], lineScale = 1, bare = false,
}: {
  bare?: boolean; // just the canvas, no scroll box (the parent sizes and crops it)
  markers?: Marker[];
  lineScale?: number; // thicker route lines (the all-floors view shows each floor smaller)
  plan: ImageData;
  W: number;
  H: number;
  lab: Int32Array; // full-res space ids
  roomI: Map<number, number>; // space id -> room index i
  roomSLI: Map<number, number>; // room index -> load (0-100), missing = not estimated
  grid: Uint16Array;
  cells: Float32Array | null; // per half-res cell load (-1 = not a hallway cell)
  gw: number;
  f: number;
  paths: Paths;
  spots: Spot[];
  selected?: number | null; // room index
  zoom?: number;
  onCell: (k: number, x: number, y: number) => void;
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d")!;
    const img = new ImageData(new Uint8ClampedArray(plan.data), W, H);
    const d = img.data;
    const gh = Math.floor(H / f);
    // SPEED: one color per space id and per grid cell in flat arrays (packed RGB, -1 = no color), so the
    // per-pixel loop is only array reads (Map lookups per pixel made each repaint very slow).
    let maxId = 0;
    for (const id of roomI.keys()) if (id > maxId) maxId = id;
    const idCol = new Int32Array(maxId + 1).fill(-1);
    const idSel = new Uint8Array(maxId + 1);
    for (const [id, ri] of roomI) {
      const v = roomSLI.get(ri);
      if (v === undefined) continue;
      const c = loadRGB(v);
      idCol[id] = (c[0] << 16) | (c[1] << 8) | c[2];
      if (selected != null && ri === selected) idSel[id] = 1;
    }
    const cellCol = new Int32Array(gw * gh).fill(-1);
    if (cells) for (let k = 0; k < cellCol.length; k++) if (cells[k] >= 0) {
      const c = loadRGB(cells[k]);
      cellCol[k] = (c[0] << 16) | (c[1] << 8) | c[2];
    }
    for (let y = 0; y < H; y++) {
      const cy = Math.min(gh - 1, Math.floor(y / f));
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const k = cy * gw + Math.min(gw - 1, Math.floor(x / f));
        const id = lab[i];
        let col = cellCol[k];
        if (col < 0 && id > 0 && id <= maxId) col = idCol[id];
        if (col < 0) continue;
        const a = id > 0 && id <= maxId && idSel[id] ? 0.85 : 0.62;
        d[4 * i] = d[4 * i] * (1 - a) + ((col >> 16) & 255) * a;
        d[4 * i + 1] = d[4 * i + 1] * (1 - a) + ((col >> 8) & 255) * a;
        d[4 * i + 2] = d[4 * i + 2] * (1 - a) + (col & 255) * a;
      }
    }
    ctx.putImageData(img, 0, 0);
    const lw = Math.max(3, W / 300) * lineScale;
    const draw = (p: number[] | undefined | null, color: string, width: number, dash: number[] = []) => {
      if (!p || p.length < 2) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.setLineDash(dash);
      ctx.beginPath();
      p.forEach((k, j) => {
        const x = ((k % gw) + 0.5) * f, y = (Math.floor(k / gw) + 0.5) * f;
        if (j) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    };
    draw(paths.ghost, ROUTE_COLORS.ghost, lw * 1.6);
    paths.alts?.forEach((p, i) => draw(p, ROUTE_COLORS.alts[i % 2], lw, [lw * 2, lw * 1.5]));
    draw(paths.short, ROUTE_COLORS.short, lw * 0.8, [lw * 1.2, lw * 1.2]);
    if (paths.calm) {
      draw(paths.calm, "#fff", lw * 2.6);
      draw(paths.calm, ROUTE_COLORS.calm, lw * 1.5);
    }
    for (const s of spots) {
      const r = Math.max(7, W / 160);
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      if (s.kind === "avoid") {
        ctx.strokeStyle = "#1c2327";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(s.x - r, s.y - r);
        ctx.lineTo(s.x + r, s.y + r);
        ctx.moveTo(s.x + r, s.y - r);
        ctx.lineTo(s.x - r, s.y + r);
        ctx.stroke();
      } else {
        ctx.fillStyle = s.kind === "quiet" ? "#2f7f6f" : s.kind === "loud" ? "#b5651d" : "#8b0aa5";
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = `bold ${r * 1.2}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(s.kind === "quiet" ? "Q" : s.kind === "loud" ? "!" : s.kind === "locker" ? "L" : s.kind === "note" ? "i" : "", s.x, s.y + 1);
      }
      ctx.restore();
    }
    for (const m of markers) {
      const r = (m.big ? 1.6 : 1) * Math.max(8, W / 140) * Math.max(1, lineScale * 0.6);
      ctx.save();
      ctx.fillStyle = m.color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = Math.max(2, r / 4);
      ctx.beginPath();
      ctx.arc(m.x, m.y, r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${r * 1.1}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(m.glyph, m.x, m.y + 1);
      if (m.label) {
        const fs = Math.max(14, W / 75) * Math.max(1, lineScale * 0.75);
        ctx.font = `bold ${fs}px sans-serif`;
        const tw = ctx.measureText(m.label).width, pad = fs * 0.35;
        const lx = Math.min(Math.max(m.x + r + 4, 0), W - tw - 2 * pad), ly = m.y - fs / 2 - pad;
        ctx.fillStyle = "rgba(20,20,30,0.88)";
        ctx.fillRect(lx, ly, tw + 2 * pad, fs + 2 * pad);
        ctx.fillStyle = "#fff";
        ctx.textAlign = "left";
        ctx.fillText(m.label, lx + pad, m.y + 1);
      }
      ctx.restore();
    }
  }, [plan, W, H, lab, roomI, roomSLI, cells, gw, f, paths, spots, selected, markers, lineScale]);

  function click(e: MouseEvent<HTMLCanvasElement>) {
    const r = ref.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W, y = ((e.clientY - r.top) / r.height) * H;
    const gh = Math.floor(H / f);
    const gx = Math.floor(x / f), gy = Math.floor(y / f);
    if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) return;
    let k = gy * gw + gx;
    if (!grid[k] && !lab[Math.floor(y) * W + Math.floor(x)]) {
      // clicked printed text / a wall line: use the nearest space
      let best = -1, bd = 1e9;
      for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
        const xx = gx + dx, yy = gy + dy;
        if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
        const kk = yy * gw + xx;
        if (grid[kk] && dx * dx + dy * dy < bd) (bd = dx * dx + dy * dy), (best = kk);
      }
      if (best < 0) return;
      k = best;
    }
    onCell(k, x, y);
  }

  const canvas = <canvas ref={ref} onClick={click} role="img" aria-label={label} style={{ width: `${zoom * 100}%`, maxWidth: "none", display: "block", cursor: "pointer" }} />;
  return bare ? canvas : <div className="overflow-auto border border-line bg-surface max-h-[75vh]">{canvas}</div>;
}

export { DOOR };
