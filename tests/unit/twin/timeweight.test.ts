import { describe, expect, it } from "vitest";
import { walkSpeed, FREE_SPEED } from "../../../web/src/lib/twin/routing";

describe("route scores are integrated over walking time", () => {
  it("walking speed follows Weidmann (1993): 1.34 m/s when empty, slower as halls fill, never below 0.25 m/s", () => {
    expect(walkSpeed(0)).toBe(FREE_SPEED);
    expect(walkSpeed(0.05)).toBeCloseTo(1.34, 2);
    expect(walkSpeed(1)).toBeLessThan(walkSpeed(0.5));
    expect(walkSpeed(2)).toBeCloseTo(1.34 * (1 - Math.exp(-1.913 * (1 / 2 - 1 / 5.4))), 6);
    expect(walkSpeed(6)).toBe(0.25);
  });
});
