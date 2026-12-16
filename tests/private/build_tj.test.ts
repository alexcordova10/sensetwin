import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { findSpaces, provisionalLabels, buildTwin } from "../../web/src/lib/floorplan/pipeline";
import { flattenLighting } from "../../web/src/lib/floorplan/segment";
import type { LabelMap } from "../../web/src/lib/floorplan/segment";
import { packI32, packU16, packU8, type SavedTwin } from "../../web/src/lib/twinstore";
import { TwinModel, DEFAULT_WEIGHTS } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";
import { runAudit } from "../../web/src/lib/twin/audit";
import { loadCV, loadPng } from "../unit/floorplan/helpers";

/*
  Builds the team's TJHSST demo twins from our hand-checked labels + corrections (data/private, never committed),
  audits routing, writes a preview image and the building file the admin imports once:
    BUILD_TJ=1 npm run audit:private -- build_tj
*/
const PRIV = path.resolve(import.meta.dirname, "../../data/private");
const OUT = process.env.TJ_PREVIEW_DIR ?? PRIV;
const FLOORS = [1, 2].filter((f) => existsSync(path.join(PRIV, `tj${f}_labels.json`)));

const TYPE_COLOR: Record<string, [number, number, number]> = {
  hallway: [250, 200, 150], lobby: [250, 170, 120], classroom: [150, 200, 250], lab: [120, 170, 240], cafeteria: [240, 120, 120],
  gym: [230, 90, 90], gym_small: [235, 140, 140], auditorium: [200, 120, 220], office: [190, 230, 190], library: [160, 230, 160],
  restroom: [200, 200, 200], storage: [170, 170, 170], mechanical: [130, 130, 130], outdoor: [225, 240, 220], other: [240, 230, 160], stairs: [210, 210, 210],
};

describe.skipIf(!process.env.BUILD_TJ)("build TJHSST demo twins", () => {
  for (const f of FLOORS) {
    it(`floor ${f}`, async () => {
      const { cv } = await loadCV();
      const flat = flattenLighting(cv, loadPng(path.join(PRIV, `tj_floor${f}.png`)));
      const T: Record<string, number> = {};
      const spaces = findSpaces(cv, flat.img, T);
      const mine = JSON.parse(readFileSync(path.join(PRIV, `tj${f}_labels.json`), "utf8")) as Record<string, [string, string]>;
      const labels: LabelMap = { ...provisionalLabels(cv, spaces) };
      for (const [id, [name, type]] of Object.entries(mine)) labels[id] = { name, type, labeled: true, confidence: 1 };
      const unlabeled = spaces.regions.filter((r) => !mine[String(r.id)]).map((r) => `${r.id}@${Math.round(r.cx)},${Math.round(r.cy)}`);
      const corrPath = path.join(PRIV, `tj${f}_corrections.json`);
      const corr = existsSync(corrPath) ? JSON.parse(readFileSync(corrPath, "utf8")) : {};
      const tw = buildTwin(cv, spaces, labels, corr, T);
      const n = tw.network;
      const rooms = n.rooms;
      const unreach = rooms.filter((r) => !r.reachable && !["outdoor", "mechanical", "storage", "hallway", "lobby"].includes(r.type)).map((r) => r.name);
      console.log(`floor ${f}: ${rooms.length} spaces; unlabeled regions: ${unlabeled.join(" ") || "none"}; unreachable rooms (${unreach.length}): ${unreach.join(", ")}`);
      const tm = new TwinModel({ grid: n.grid, disp: n.disp, width: n.width, w: n.w, h: n.h, f: n.f, scale: n.scale, rooms });
      tm.compute(1, DEFAULT_WEIGHTS);
      const audit = runAudit(tm, { maxTrips: 1200 });
      console.log(`floor ${f} audit:`, JSON.stringify(audit));
      expect(audit.cutThroughs).toBe(0);

      // preview: rooms colored by type, unreachable rooms striped red
      const W = tw.W, H = tw.H, png = new PNG({ width: W, height: H });
      const byId = new Map(rooms.map((r) => [r.i, r]));
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const k = (y * W + x) * 4, g = n.disp[Math.floor(y / n.f) * n.w + Math.floor(x / n.f)];
          const r = byId.get(g), base = [flat.img.data[k], flat.img.data[k + 1], flat.img.data[k + 2]];
          let c = r ? TYPE_COLOR[r.type] ?? [255, 0, 255] : null;
          if (r && !r.reachable && !["outdoor", "mechanical", "storage"].includes(r.type) && (x + y) % 8 < 3) c = [255, 0, 0];
          for (let j = 0; j < 3; j++) png.data[k + j] = c ? Math.round(base[j] * 0.45 + c[j] * 0.55) : base[j];
          png.data[k + 3] = 255;
        }
      for (const d of n.doors ?? []) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const x = d.x + dx, y = d.y + dy;
        if (x >= 0 && y >= 0 && x < W && y < H) png.data.set([0, 140, 0, 255], (y * W + x) * 4);
      }
      writeFileSync(path.join(OUT, `tj${f}_preview.png`), PNG.sync.write(png));

      // the building file (same format as "Download my building")
      const planPng = new PNG({ width: W, height: H });
      planPng.data.set(flat.img.data);
      const now = new Date().toISOString();
      const saved: SavedTwin = {
        version: 1, id: `tjhsst-floor-${f}`, name: "TJHSST", floor: String(f), createdAt: now, updatedAt: now, W, H,
        planJpeg: "data:image/png;base64," + PNG.sync.write(planPng).toString("base64"), regions: spaces.regions, scale: spaces.scale,
        spacesLab: await packI32(spaces.lab), labels, corrections: corr, aiLabels: false,
        twin: { lab: await packI32(tw.lab), labels: tw.labels, provisional: false, repairs: tw.repairs,
          network: { ...n, grid: await packU16(n.grid), disp: await packU16(n.disp), width: await packU8(n.width) } },
        georef: null, timings: T,
        connectors: existsSync(path.join(PRIV, `tj${f}_connectors.json`)) ? JSON.parse(readFileSync(path.join(PRIV, `tj${f}_connectors.json`), "utf8")) : [],
      };
      writeFileSync(path.join(PRIV, `tjhsst-floor-${f}.sensetwin.json`), JSON.stringify(saved));
      console.log(`wrote tjhsst-floor-${f}.sensetwin.json`, Math.round(JSON.stringify(saved).length / 1024), "KB");
    }, 600_000);
  }
});
