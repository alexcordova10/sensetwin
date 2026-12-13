import { it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { TwinModel, DEFAULT_WEIGHTS } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";
// Finds likely hallway gaps: nearby rooms (< 35 m apart) whose shortest hallway route is > 3x the straight line.
const un = (s: string) => gunzipSync(Buffer.from(s, "base64"));
for (const f of [1, 2]) it.skipIf(!process.env.DBG)(`gaps floor ${f}`, () => {
  const t = JSON.parse(readFileSync(path.resolve(import.meta.dirname, `../../data/private/tjhsst-floor-${f}.sensetwin.json`), "utf8"));
  const n = t.twin.network, b = un(n.grid), d = un(n.disp);
  const tm = new TwinModel({ grid: new Uint16Array(b.buffer, b.byteOffset, b.length / 2), disp: new Uint16Array(d.buffer, d.byteOffset, d.length / 2), width: new Uint8Array(un(n.width)), w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
  tm.compute(0, DEFAULT_WEIGHTS);
  const R = new Router(tm), mpp = Math.sqrt(n.scale);
  const rooms = tm.d.rooms.filter((r) => r.reachable && ["classroom", "lab", "cafeteria", "library", "gym", "office"].includes(r.type));
  const bad: string[] = [];
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    const A = rooms[i], B = rooms[j], st = Math.hypot(A.cx - B.cx, A.cy - B.cy) * mpp;
    if (st > 35) continue;
    const s = R.route(A, B, 0, { period: 0, spots: [], avoid: [], useAvoid: false });
    if (s && s.m > 3 * st + 25) bad.push(`${A.name} (${Math.round(A.cx)},${Math.round(A.cy)}) -> ${B.name} (${Math.round(B.cx)},${Math.round(B.cy)}): ${Math.round(st)} m apart, route ${Math.round(s.m)} m`);
  }
  console.log(`floor ${f}: ${bad.length} suspicious pairs\n` + bad.slice(0, 40).join("\n"));
});
