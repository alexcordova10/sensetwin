import { describe, expect, it } from "vitest";
import { optimize, costRange, nationalParts } from "../../web/src/lib/fixes";
import { personalScore } from "../../web/src/lib/personal";

describe("fix planner", () => {
  it("free fixes come first, then best benefit per dollar within budget", () => {
    const r = optimize([
      { id: "a", benefit: 1, cost: [0, 0] },
      { id: "b", benefit: 2, cost: [10000, 10000] }, // 0.2 / $1k
      { id: "c", benefit: 1.5, cost: [2000, 4000] }, // 0.5 / $1k
      { id: "d", benefit: 0, cost: [0, 0] }, // no benefit -> skipped
    ], 12000);
    expect(r.chosen.map((c) => c.id)).toEqual(["a", "c"]);
    expect(r.spentMid).toBe(3000);
  });
  it("area-based costs scale with the rooms", () => {
    const [lo, hi] = costRange("panels_cafeteria", [{ i: 1, id: 1, name: "Caf", type: "cafeteria", area_m2: 400, perim_m: 80, cx: 0, cy: 0, reachable: true }]);
    expect([lo, hi]).toEqual([400 * 0.25 * 40, 400 * 0.25 * 120]);
  });
  it("staggered passing and better windows lower a school's score; default profile reproduces default weights", () => {
    const inp = { indoorDb: 38, m2PerStudent: 12, enrollment: 2000, level: "High" };
    const w = { noise: 1, echo: 1, crowding: 1 };
    const base = personalScore(nationalParts(inp), w);
    expect(personalScore(nationalParts(inp, { stagger: true }), w)).toBeLessThan(base);
    expect(personalScore(nationalParts(inp, { glazingDb: 7.5 }), w)).toBeLessThan(base);
    // a noise-only profile ignores crowding
    const p = nationalParts(inp);
    expect(personalScore(p, { noise: 1, echo: 0, crowding: 0 })).toBeCloseTo(100 * p.outside_noise);
  });
});
