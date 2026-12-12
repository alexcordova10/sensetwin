/*
  Fix planner logic. Costs are rough estimates ("ESTIMATE – verify") from config/fixes.yaml; effects run through the
  same physics as everything else. The optimizer is greedy and transparent: free fixes first, then the fix with the
  most benefit (score points lowered) per dollar, until the budget runs out.
*/
import acoustics from "../data/acoustics.json";
import type { Fixes, TwinRoom } from "./twin/model";

type Cost = { low?: number; high?: number; per_m2_panel_low?: number; per_m2_panel_high?: number; panel_fraction_of_floor?: number; per_m2_floor_low?: number; per_m2_floor_high?: number; note: string };
export type FixDef = { name: string; scope: string[]; cost_usd: Cost; effect: string; benefit_note?: string };
export const FIXES = (acoustics as unknown as { fixes: Record<string, FixDef> }).fixes;

export const TWIN_FIX_IDS = ["staggered_passing", "split_lunch", "panels_cafeteria", "panels_gym", "panels_hallways", "ceiling_tiles", "quiet_room"] as const;
export const BUILDING_FIX_IDS = ["staggered_passing", "facade_glazing"] as const;

// Cost range for a fix in a given building (area-based fixes use the room areas from the floor plan).
export function costRange(id: string, rooms: TwinRoom[] = []): [number, number] {
  const c = FIXES[id].cost_usd;
  if (c.low != null && c.high != null) return [c.low, c.high];
  const types = id === "panels_cafeteria" ? ["cafeteria"] : id === "panels_gym" ? ["gym", "gym_small"] : id === "panels_hallways" ? ["hallway", "lobby"] : id === "ceiling_tiles" ? ["classroom", "lab"] : [];
  const area = rooms.filter((r) => types.includes(r.type)).reduce((a, r) => a + r.area_m2, 0);
  if (c.per_m2_panel_low != null) return [area * (c.panel_fraction_of_floor ?? 0.25) * c.per_m2_panel_low, area * (c.panel_fraction_of_floor ?? 0.25) * c.per_m2_panel_high!];
  if (c.per_m2_floor_low != null) return [area * c.per_m2_floor_low, area * c.per_m2_floor_high!];
  return [0, 0];
}

// Which model changes a set of twin fixes means.
export function twinFixes(ids: string[], rooms: TwinRoom[]): Fixes {
  const panelTypes = new Set<string>();
  if (ids.includes("panels_cafeteria")) panelTypes.add("cafeteria");
  if (ids.includes("panels_gym")) ["gym", "gym_small"].forEach((t) => panelTypes.add(t));
  if (ids.includes("panels_hallways")) ["hallway", "lobby"].forEach((t) => panelTypes.add(t));
  return {
    panels: rooms.filter((r) => panelTypes.has(r.type)).map((r) => r.i),
    stagger: ids.includes("staggered_passing"),
    lunchSplit: ids.includes("split_lunch"),
    ceilingTiles: ids.includes("ceiling_tiles"),
  };
}

export type Candidate = { id: string; benefit: number; cost: [number, number] };

// Greedy: free fixes with any benefit first (largest benefit first), then best benefit per dollar (mid cost) within budget.
export function optimize(cands: Candidate[], budget: number): { chosen: Candidate[]; spentMid: number } {
  const useful = cands.filter((c) => c.benefit > 0.05);
  const free = useful.filter((c) => c.cost[1] === 0).sort((a, b) => b.benefit - a.benefit);
  const paid = useful.filter((c) => c.cost[1] > 0).sort((a, b) => b.benefit / ((b.cost[0] + b.cost[1]) / 2) - a.benefit / ((a.cost[0] + a.cost[1]) / 2));
  const chosen = [...free];
  let spent = 0;
  for (const c of paid) {
    const mid = (c.cost[0] + c.cost[1]) / 2;
    if (spent + mid <= budget) {
      chosen.push(c);
      spent += mid;
    }
  }
  return { chosen, spentMid: spent };
}

// ---- building level (national map): staggered passing and better windows, through the same curves as the pipeline ----
const TYPICAL_M2: Record<string, [number, number]> = { Elementary: [11.3, 17.5], Middle: [13.4, 16.1], High: [15.5, 17.2], Prekindergarten: [11.3, 17.5], Other: [11.3, 17.5] };
export function nationalParts(inp: { indoorDb: number; m2PerStudent: number; enrollment: number; level: string }, fx: { stagger?: boolean; glazingDb?: number } = {}) {
  const typ = TYPICAL_M2[inp.level] ?? TYPICAL_M2.Other;
  const typical = (typ[0] + typ[1]) / 2;
  const noiseIn = inp.indoorDb - (fx.glazingDb ?? 0);
  const crowd = (m2: number) => 1 - Math.exp(-typical / Math.max(m2, 0.5));
  const size = (n: number) => 1 - Math.exp(-n / 1200);
  // Staggered passing only changes the passing periods. Like the building twin, we average three times of day
  // (class time, passing period, lunch) equally, so ~40% fewer students moving at once (assumption) counts in one of three.
  const share = fx.stagger ? 1 / 3 : 0;
  return {
    outside_noise: 1 / (1 + Math.exp(-(noiseIn - 35) / 4)),
    crowding: (1 - share) * crowd(inp.m2PerStudent) + share * crowd(inp.m2PerStudent / 0.6),
    school_size: (1 - share) * size(inp.enrollment) + share * size(inp.enrollment * 0.6),
  };
}

export const fmtUSD = (v: number) => (v === 0 ? "free" : v < 1000 ? `$${Math.round(v / 10) * 10}` : `$${(Math.round(v / 100) / 10).toLocaleString()}k`);
