import { useEffect, useRef, type MouseEvent } from "react";

/*
  Draws a floor plan with its spaces tinted by room type, the walking network (optional), doorway markers, and
  the selected space outlined. Clicks are reported in IMAGE pixel coordinates (independent of zoom).
*/

export const TYPE_COLORS: Record<string, [number, number, number]> = {
  hallway: [233, 216, 166], lobby: [234, 210, 168], classroom: [168, 197, 218], lab: [184, 179, 217], office: [201, 214, 182],
  gym: [240, 181, 157], gym_small: [240, 196, 170], cafeteria: [242, 200, 121], library: [159, 208, 192], auditorium: [212, 165, 196],
  restroom: [207, 207, 207], stairs: [189, 189, 189], storage: [217, 217, 217], mechanical: [200, 200, 200], outdoor: [230, 239, 225],
  other: [220, 220, 205], unknown: [235, 235, 235],
};

export type ViewSpace = { id: number; type: string; lowConfidence?: boolean; unreachable?: boolean };

export default function PlanView({
  plan, W, H, lab, spaces, selected, network, doors, zoom = 1, onPick, onPoint, mode = "pick", boxDraft, pointDraft, className = "",
}: {
  plan: ImageData;
  W: number;
  H: number;
  lab: Int32Array | null;
  spaces: Map<number, ViewSpace>;
  selected?: number | null;
  network?: { grid: Uint16Array; w: number; h: number; f: number } | null;
  doors?: { x: number; y: number; pass: number }[];
  zoom?: number;
  onPick?: (id: number, x: number, y: number) => void;
  onPoint?: (x: number, y: number) => void;
  mode?: "pick" | "point";
  boxDraft?: [number, number, number, number] | null;
  pointDraft?: [number, number] | null;
  className?: string;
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
    if (lab) {
      for (let i = 0; i < lab.length; i++) {
        const s = spaces.get(lab[i]);
        if (!s) continue;
        const col = TYPE_COLORS[s.type] ?? TYPE_COLORS.unknown;
        const a = s.id === selected ? 0.75 : 0.5;
        d[4 * i] = d[4 * i] * (1 - a) + col[0] * a;
        d[4 * i + 1] = d[4 * i + 1] * (1 - a) + col[1] * a;
        d[4 * i + 2] = d[4 * i + 2] * (1 - a) + col[2] * a;
        // diagonal hatching on spaces the walking network can't reach, and on low-confidence labels
        if ((s.unreachable || s.lowConfidence) && ((i % W) + Math.floor(i / W)) % 9 === 0) {
          d[4 * i] = s.unreachable ? 110 : 160;
          d[4 * i + 1] = s.unreachable ? 43 : 100;
          d[4 * i + 2] = s.unreachable ? 87 : 60;
        }
      }
    }
    if (network) {
      // walking network (half-resolution cells): mulberry dots, doorway cells darker
      const { grid, w, h, f } = network;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = grid[y * w + x];
        if (!v || (x + y) % 2) continue;
        const i = (y * f + 1) * W + x * f + 1;
        const dark = v === 65535;
        d[4 * i] = dark ? 87 : 110;
        d[4 * i + 1] = dark ? 32 : 43;
        d[4 * i + 2] = dark ? 74 : 87;
      }
    }
    ctx.putImageData(img, 0, 0);
    for (const door of doors ?? []) {
      ctx.beginPath();
      ctx.arc(door.x, door.y, Math.max(3, W / 400), 0, 2 * Math.PI);
      ctx.fillStyle = door.pass === 3 ? "#f2c879" : "#6e2b57";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
    if (boxDraft) {
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#6e2b57";
      ctx.strokeRect(boxDraft[0], boxDraft[1], boxDraft[2] - boxDraft[0], boxDraft[3] - boxDraft[1]);
      ctx.setLineDash([]);
    }
    if (pointDraft) {
      ctx.beginPath();
      ctx.arc(pointDraft[0], pointDraft[1], 6, 0, 2 * Math.PI);
      ctx.fillStyle = "#6e2b57";
      ctx.fill();
    }
  }, [plan, W, H, lab, spaces, selected, network, doors, boxDraft, pointDraft]);

  function click(e: MouseEvent<HTMLCanvasElement>) {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * W), y = Math.round(((e.clientY - r.top) / r.height) * H);
    if (mode === "point") onPoint?.(x, y);
    else if (lab) onPick?.(lab[y * W + x], x, y);
  }

  return (
    <div className={`overflow-auto rounded-[var(--radius)] border border-line bg-surface ${className}`}>
      <canvas
        ref={ref}
        onClick={click}
        style={{ width: `${zoom * 100}%`, maxWidth: "none", display: "block", cursor: mode === "point" ? "crosshair" : "pointer" }}
        role="img"
        aria-label="Floor plan with detected spaces colored by type. Use the list of spaces to select one by keyboard."
      />
    </div>
  );
}
