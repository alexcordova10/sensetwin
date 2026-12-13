import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { TwinModel, DEFAULT_WEIGHTS } from "../../web/src/lib/twin/model";
import { Router } from "../../web/src/lib/twin/routing";

// The admin demo schedule must route: every room exists, is reachable, and every class change has a hallway route.
const FILE = path.resolve(import.meta.dirname, "../../data/private/tjhsst-floor-1.sensetwin.json");
const un = (s: string) => gunzipSync(Buffer.from(s, "base64"));
describe.skipIf(!existsSync(FILE))("TJ demo schedule", () => {
  it("every class change in the demo schedule has a hallway-only calm route", () => {
    const t = JSON.parse(readFileSync(FILE, "utf8"));
    const n = t.twin.network;
    const b16 = un(n.grid), d16 = un(n.disp), w8 = un(n.width);
    const tm = new TwinModel({ grid: new Uint16Array(b16.buffer, b16.byteOffset, b16.length / 2), disp: new Uint16Array(d16.buffer, d16.byteOffset, d16.length / 2), width: new Uint8Array(w8), w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms });
    const router = new Router(tm);
    const days = {
      blue: ["7 Optics", "Room 74", "Cafeteria", "15 CS Lab", "22 BIO"],
      red: ["Room 135", "34 D&T", "Cafeteria", "Room 87", "9 Energy", "Room 58"],
      anchor: ["Room 111", "7 Optics", "Room 74", "15 CS Lab", "Cafeteria", "22 BIO", "Room 135", "34 D&T", "Room 87"],
    };
    for (const [day, seq] of Object.entries(days)) {
      for (let i = 0; i + 1 < seq.length; i++) {
        const a = tm.d.rooms.find((r) => r.name === seq[i]), b = tm.d.rooms.find((r) => r.name === seq[i + 1]);
        expect(a?.reachable, seq[i]).toBe(true);
        expect(b?.reachable, seq[i + 1]).toBe(true);
        const p = seq[i + 1] === "Cafeteria" ? 2 : 1;
        tm.compute(p, DEFAULT_WEIGHTS);
        const r = router.calmRoute(a!, b!, 12, { period: p, spots: [], avoid: [] });
        expect(r, `${day}: ${seq[i]} -> ${seq[i + 1]}`).toBeTruthy();
        expect(r!.cutThrough).toBe(false);
        console.log(`${day}: ${seq[i]} -> ${seq[i + 1]}: ${Math.round(r!.m)} m, SenseTwin route score ${Math.round(100 - r!.avg)}`);
      }
    }
  });
});
