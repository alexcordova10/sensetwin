import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as P from "../../web/src/lib/physics";

// The TypeScript physics must match the Python reference within 1% (fixture written by tests/python/test_physics.py).
type Case = { floor: number; h: number; per: number | null; a: [number, number, number]; S: number; A: number; rt: number; sab: number; eyr: number; occ: number; leak: number };
const cases: Case[] = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../fixtures/physics_cases.json"), "utf8"));
const close = (a: number, b: number) => Math.abs(a - b) <= 0.01 * Math.abs(b);

describe("physics: TypeScript = Python within 1%", () => {
  it.each(cases.map((c, i) => [i, c] as [number, Case]))("case %i", (_i, c) => {
    const s = P.shoeboxSurfaces(c.floor, c.h, c.per ?? undefined);
    const A = P.absorption(s, c.a[0], c.a[1], c.a[2], 25, 0.45);
    expect(close(P.totalArea(s), c.S)).toBe(true);
    expect(close(A, c.A)).toBe(true);
    expect(close(P.rt60(c.floor * c.h, s, A), c.rt)).toBe(true);
    expect(close(P.rt60Sabine(c.floor * c.h, A), c.sab)).toBe(true);
    expect(close(P.rt60Eyring(c.floor * c.h, P.totalArea(s), A), c.eyr)).toBe(true);
    expect(close(P.occupiedLevel(68, P.rt60(c.floor * c.h, s, A), 0.6), c.occ)).toBe(true);
    expect(close(P.doorLeak(85, 17.5), c.leak)).toBe(true);
  });
  it("hand-checked classroom: 9 x 7 x 3 m, tile ceiling -> 0.505 s (Eyring)", () => {
    const s = { floor: 63, ceiling: 63, walls: 96 };
    expect(P.rt60(189, s, P.absorption(s, 0.03, 0.7, 0.07))).toBeCloseTo(0.505, 2);
  });
});
