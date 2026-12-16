import { it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import seedrandom from "../../web/node_modules/seedrandom/index.js";
import { TwinModel, DEFAULT_WEIGHTS, type Period } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";

// How much does time-weighting move route scores? (old = distance-weighted average)
const un = (s: string) => gunzipSync(Buffer.from(s, "base64"));
for (const f of [1, 2]) {
  const FILE = path.resolve(import.meta.dirname, `../../data/private/tjhsst-floor-${f}.sensetwin.json`);
  it.skipIf(!existsSync(FILE))(`time-weighted route scores vs old, TJ floor ${f}`, () => {
    const t = JSON.parse(readFileSync(FILE, "utf8")), n = t.twin.network, b = un(n.grid), d = un(n.disp);
    const tm = new TwinModel({ grid: new Uint16Array(b.buffer, b.byteOffset, b.length / 2), disp: new Uint16Array(d.buffer, d.byteOffset, d.length / 2), width: new Uint8Array(un(n.width)), w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
    const R = new Router(tm), rng = seedrandom("tw");
    const rooms = tm.d.rooms.filter((r) => r.reachable && ["classroom", "lab", "cafeteria", "library", "gym", "office"].includes(r.type));
    for (const p of [0, 1, 2] as Period[]) {
      tm.compute(p, DEFAULT_WEIGHTS);
      const diffs: number[] = [], speeds: number[] = [];
      for (let i = 0; i < 400; i++) {
        const a = rooms[Math.floor(rng() * rooms.length)], c = rooms[Math.floor(rng() * rooms.length)];
        if (a === c) continue;
        const r = R.calmRoute(a, c, 12, { period: p, spots: [], avoid: [] });
        if (!r) continue;
        diffs.push((100 - r.avg) - (100 - r.avgByDistance)); // change in the SenseTwin route score
        speeds.push(r.m / r.sec);
      }
      const abs = diffs.map(Math.abs).sort((x, y) => x - y), q = (a: number[], v: number) => a[Math.floor(a.length * v)];
      console.log(`floor ${f} ${["class", "passing", "lunch"][p].padEnd(7)}: route score change median ${q([...diffs].sort((x, y) => x - y), 0.5).toFixed(1)}, |change| median ${q(abs, 0.5).toFixed(1)}, 90th ${q(abs, 0.9).toFixed(1)}, max ${abs.at(-1)!.toFixed(1)} points; avg walking speed ${(speeds.reduce((x, y) => x + y, 0) / speeds.length).toFixed(2)} m/s`);
    }
  }, 300_000);
}
