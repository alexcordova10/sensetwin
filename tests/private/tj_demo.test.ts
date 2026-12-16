import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { TwinModel, DEFAULT_WEIGHTS, type TwinRoom } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";
import { planBetweenFloors, type Floor } from "../../web/src/lib/twin/floors";

// The admin demo schedule (classes on both floors) must route: every class change has a hallway-only calm route.
const un = (s: string) => gunzipSync(Buffer.from(s, "base64"));
const FILE = (f: number) => path.resolve(import.meta.dirname, `../../data/private/tjhsst-floor-${f}.sensetwin.json`);
function load(f: number): Floor {
  const t = JSON.parse(readFileSync(FILE(f), "utf8")), n = t.twin.network, b = un(n.grid), d = un(n.disp);
  const tm = new TwinModel({ grid: new Uint16Array(b.buffer, b.byteOffset, b.length / 2), disp: new Uint16Array(d.buffer, d.byteOffset, d.length / 2), width: new Uint8Array(un(n.width)), w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
  return { id: t.id, floor: t.floor, tm, router: new Router(tm), connectors: t.connectors ?? [] };
}
describe.skipIf(!existsSync(FILE(1)) || !existsSync(FILE(2)))("TJ demo schedule", () => {
  it("every class change (both floors) has a hallway-only calm route", () => {
    const floors = [load(1), load(2)];
    const find = (name: string): [Floor, TwinRoom] => {
      for (const F of floors) { const r = F.tm.d.rooms.find((x) => x.name === name && x.reachable); if (r) return [F, r]; }
      throw new Error(`room not found: ${name}`);
    };
    const days = {
      blue: ["7 Optics", "207 Robot", "Cafeteria", "Room 211", "22 BIO"],
      red: ["Room 135", "203 DNA", "Cafeteria", "241 Lecture Hall", "Library", "Room 58"],
      anchor: ["Room 111", "7 Optics", "207 Robot", "15 CS Lab", "Cafeteria", "Room 211", "Room 135", "203 DNA", "Room 87"],
    };
    for (const [day, seq] of Object.entries(days)) {
      for (let i = 0; i + 1 < seq.length; i++) {
        const [A, a] = find(seq[i]), [B, b] = find(seq[i + 1]);
        const p = seq[i + 1] === "Cafeteria" ? 2 : 1;
        floors.forEach((F) => F.tm.compute(p, DEFAULT_WEIGHTS));
        const o = () => ({ period: p as 1 | 2, spots: [], avoid: [] });
        if (A === B) {
          const r = A.router.calmRoute(a, b, 12, o())!;
          expect(r, `${day}: ${seq[i]} -> ${seq[i + 1]}`).toBeTruthy();
          expect(r.cutThrough).toBe(false);
          console.log(`${day}: ${seq[i]} -> ${seq[i + 1]} (floor ${A.floor}): ${Math.round(r.m)} m, ${Math.round(r.sec)} s, route score ${Math.round(100 - r.avg)}`);
        } else {
          const r = planBetweenFloors(A, a, B, b, 12, o)!;
          expect(r, `${day}: ${seq[i]} -> ${seq[i + 1]}`).toBeTruthy();
          expect(r.calm.legs.some((l) => l.route.cutThrough)).toBe(false);
          console.log(`${day}: ${seq[i]} (fl ${A.floor}) -> ${seq[i + 1]} (fl ${B.floor}) via ${r.calm.via.name}: ${Math.round(r.calm.m)} m, ${Math.round(r.calm.sec)} s, route score ${Math.round(100 - r.calm.avg)}`);
        }
      }
    }
  });
});
