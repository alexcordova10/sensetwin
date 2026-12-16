import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import seedrandom from "../../web/node_modules/seedrandom/index.js";
import { TwinModel, DEFAULT_WEIGHTS, type Period } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";
import { connectorCell, planBetweenFloors, type Floor } from "../../web/src/lib/twin/floors";

// TJHSST floor 1 <-> floor 2: every staircase reaches a hallway on both floors; trips follow the routing rules.
const un = (s: string) => gunzipSync(Buffer.from(s, "base64"));
const FILE = (f: number) => path.resolve(import.meta.dirname, `../../data/private/tjhsst-floor-${f}.sensetwin.json`);
function load(f: number): Floor {
  const t = JSON.parse(readFileSync(FILE(f), "utf8")), n = t.twin.network, b = un(n.grid), d = un(n.disp);
  const tm = new TwinModel({ grid: new Uint16Array(b.buffer, b.byteOffset, b.length / 2), disp: new Uint16Array(d.buffer, d.byteOffset, d.length / 2), width: new Uint8Array(un(n.width)), w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
  return { id: t.id, floor: t.floor, tm, router: new Router(tm), connectors: t.connectors ?? [] };
}
describe.skipIf(!existsSync(FILE(1)) || !existsSync(FILE(2)))("TJHSST between floors", () => {
  const F1 = load(1), F2 = load(2);
  it("every staircase connects to a hallway on both floors", () => {
    for (const [F, c] of [...F1.connectors.map((c) => [F1, c] as const), ...F2.connectors.map((c) => [F2, c] as const)]) {
      const k = connectorCell(F, c);
      if (k < 0) console.log(`NOT CONNECTED: floor ${F.floor} ${c.name} at ${c.x},${c.y}`);
      expect(k, `${c.name} floor ${F.floor}`).toBeGreaterThanOrEqual(0);
    }
  });
  it("floor-to-floor trips: hallways only, within the length cap, sensible staircases", () => {
    const rooms = (F: Floor) => F.tm.d.rooms.filter((r) => r.reachable && ["classroom", "lab", "cafeteria", "library", "gym", "office", "auditorium"].includes(r.type));
    const r1 = rooms(F1), r2 = rooms(F2), rng = seedrandom("floors");
    for (const p of [0, 1, 2] as Period[]) {
      F1.tm.compute(p, DEFAULT_WEIGHTS);
      F2.tm.compute(p, DEFAULT_WEIGHTS);
      const used = new Map<string, number>();
      let trips = 0, fail = 0, cut = 0, over = 0, secs: number[] = [], detour: number[] = [];
      for (let i = 0; i < 300; i++) {
        const up = i % 2 === 0;
        const [A, B, ra, rb] = up ? [F1, F2, r1, r2] : [F2, F1, r2, r1];
        const a = ra[Math.floor(rng() * ra.length)], b = rb[Math.floor(rng() * rb.length)];
        const r = planBetweenFloors(A, a, B, b, 12, () => ({ period: p, spots: [], avoid: [] }));
        trips++;
        if (!r) { fail++; continue; }
        if (r.calm.legs.some((l) => l.route.cutThrough)) cut++;
        if (r.calm.m > r.short.m * 1.35 + 15 + 1e-6) over++;
        used.set(r.calm.via.name, (used.get(r.calm.via.name) ?? 0) + 1);
        secs.push(r.calm.sec);
        detour.push(r.calm.m / Math.max(r.short.m, 1));
      }
      const med = (x: number[]) => [...x].sort((a, b) => a - b)[x.length >> 1];
      console.log(`${["class", "passing", "lunch"][p]}: ${trips} trips, ${fail} no route, ${cut} cut-throughs, ${over} over cap; median walk ${Math.round(med(secs))} s, median calm/shortest ${med(detour).toFixed(2)}; stairs used: ${[...used].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n.split(" (")[0]} ${c}`).join(", ")}`);
      expect(fail).toBe(0);
      expect(cut).toBe(0);
      expect(over).toBe(0);
    }
  }, 600_000);
  it("demo trips look right", () => {
    F1.tm.compute(1, DEFAULT_WEIGHTS);
    F2.tm.compute(1, DEFAULT_WEIGHTS);
    for (const [fa, na, fb, nb] of [[F1, "Room 74", F2, "207 Robot"], [F1, "Cafeteria", F2, "Library"], [F2, "241 Lecture Hall", F1, "Gym 1"], [F1, "15 CS Lab", F2, "Room 211"]] as const) {
      const a = fa.tm.d.rooms.find((r) => r.name === na)!, b = fb.tm.d.rooms.find((r) => r.name === nb)!;
      const r = planBetweenFloors(fa, a, fb, b, 12, () => ({ period: 1, spots: [], avoid: [] }))!;
      console.log(`${na} (fl ${fa.floor}) -> ${nb} (fl ${fb.floor}): via ${r.calm.via.name}, ${Math.round(r.calm.m)} m, ${Math.round(r.calm.sec)} s, route score ${Math.round(100 - r.calm.avg)}; shortest uses ${r.short.via.name} (${Math.round(r.short.m)} m)`);
    }
  });
});
