/*
  The Planning assistant's tools. Claude decides which tool to call; the tool itself runs HERE, in your browser,
  on SenseTwin's own data and physics. So every number Claude can quote comes from one of these results, with its
  source label. Your building twin never leaves your device: Claude only sees the small summaries returned below.
*/
import { loadSchool, loadSearch, searchSchools, stateOf, type SchoolDetail } from "./schools";
import { BUILDING_FIX_IDS, FIXES, TWIN_FIX_IDS, costRange, nationalParts, optimize, type Candidate } from "./fixes";
import { personalScore } from "./personal";
import { toScore } from "./score";
import { call, initTwin, type Computed, type RouteResult } from "./twin/client";
import { listTwins, loadTwin, unpackNetwork } from "./twinstore";
import { loadUserData, modelReadings } from "./userdata";
import type { Period, Spot, TwinRoom, Weights } from "./twin/model";

export const MY_BUILDING = "my_building";
const r1 = (v: number) => Math.round(v * 10) / 10;
const tri = (t: [number, number, number]) => ({ low: r1(t[0]), likely: r1(t[1]), high: r1(t[2]) });

// What the page shows next to the chat (the "map updates").
export type Visual = { kind: "school"; id: string; name: string; lat: number; lon: number } | { kind: "route"; from: number; to: number; period: Period; text: string };

export type ToolContext = { weights: Weights; onVisual: (v: Visual) => void };

let twin: { id: string; name: string; rooms: TwinRoom[]; spots: Spot[]; mr: Awaited<ReturnType<typeof modelReadings>> } | null = null;
async function ensureTwin() {
  if (twin) return twin;
  const list = await listTwins().catch(() => []);
  if (!list.length) return null;
  const t = await loadTwin(list[0].id);
  if (!t) return null;
  const net = await unpackNetwork(t);
  await initTwin({ grid: net.grid, disp: net.disp, width: net.width, w: net.w, h: net.h, f: net.f, scale: net.scale, rooms: net.rooms });
  twin = { id: t.id, name: `${t.name}, floor ${t.floor}`, rooms: net.rooms, spots: (await loadUserData(t.id)).spots, mr: await modelReadings(t.id) };
  return twin;
}
export const forgetTwin = () => (twin = null);

const NO_TWIN = { error: "The user hasn't added a building twin on this device. Suggest they add one under My building (it stays private on their device)." };

function findRoom(rooms: TwinRoom[], name: string): TwinRoom | undefined {
  const q = name.trim().toLowerCase();
  const ok = rooms.filter((r) => r.reachable);
  return ok.find((r) => r.name.toLowerCase() === q) ?? ok.find((r) => r.name.toLowerCase().includes(q)) ?? ok.find((r) => r.type === q);
}

function schoolBrief(d: SchoolDetail, w: Weights) {
  const at = (q: 0 | 1 | 2) => personalScore({ outside_noise: d.components.outside_noise[q], crowding: d.components.crowding[q], school_size: d.components.school_size[q] }, w);
  return {
    id: d.id, name: d.name, city: d.city, state: d.state, level: d.level, enrollment: d.enrollment,
    sensetwin_score_0_100: { low: r1(toScore(d.score[0])), likely: r1(toScore(d.score[1])), high: r1(toScore(d.score[2])), meaning: "lower = calmer (100 = most sensory load)", source: "simulated (Monte Carlo from public data)" },
    for_users_profile: { low: r1(toScore(Math.min(at(0), at(2)))), likely: r1(toScore(at(1))), high: r1(toScore(Math.max(at(0), at(2)))), source: "simulated" },
    pending: d.pending,
  };
}

function schoolFixScore(d: SchoolDetail, ids: string[], w: Weights) {
  const inp = { indoorDb: d.inputs.indoor_from_outside_db[1], m2PerStudent: d.inputs.m2_per_student[1], enrollment: d.enrollment, level: d.level };
  return personalScore(nationalParts(inp, { stagger: ids.includes("staggered_passing"), glazingDb: ids.includes("facade_glazing") ? 7.5 : 0 }), w);
}

const fixInfo = (id: string, rooms?: TwinRoom[]) => {
  const c = costRange(id, rooms);
  return { id, name: FIXES[id].name, effect: FIXES[id].effect, cost_usd: c[1] === 0 ? "free" : { low: Math.round(c[0]), high: Math.round(c[1]), label: "ESTIMATE – verify" } };
};

async function twinPlan(w: Weights, chosen: string[]) {
  return call<{ base: { score: number; perPeriod: number[] }; each: Record<string, number>; combo: { score: number; perPeriod: number[] } }>({ type: "fixPlan", weights: w, ids: [...TWIN_FIX_IDS], chosen, ...(twin?.mr ?? {}) });
}

const periodOf = (p: string): Period => (p === "class" ? 0 : p === "lunch" ? 2 : 1);

export async function runTool(name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<unknown> {
  const w = ctx.weights;
  switch (name) {
    case "search_schools": {
      const st = String(input.state ?? "VA").toUpperCase();
      const rows = await loadSearch(st).catch(() => []);
      return { state: st, results: searchSchools(rows, String(input.query ?? ""), 8).map((r) => ({ id: r.id, name: r.name, city: r.city, level: r.level, enrollment: r.enrollment, sensetwin_score_0_100: { low: toScore(r.score[0]), likely: toScore(r.score[1]), high: toScore(r.score[2]), meaning: "lower = calmer", source: "simulated" }, pending: r.pending })) };
    }
    case "get_school": {
      const id = String(input.school_id);
      if (id === MY_BUILDING) {
        const t = await ensureTwin();
        if (!t) return NO_TWIN;
        const plan = await twinPlan(w, []);
        const types: Record<string, number> = {};
        for (const r of t.rooms) types[r.type] = (types[r.type] ?? 0) + 1;
        return {
          id: MY_BUILDING, name: t.name,
          building_sensetwin_score_0_100: { value: r1(toScore(plan.base.score)), by_period: { class: r1(toScore(plan.base.perPeriod[0])), passing: r1(toScore(plan.base.perPeriod[1])), lunch: r1(toScore(plan.base.perPeriod[2])) }, meaning: "lower = calmer", source: "simulated (room physics from floor plan)" },
          room_types: types,
          rooms: t.rooms.filter((r) => r.reachable && r.type !== "hallway").slice(0, 80).map((r) => r.name),
          fixes: TWIN_FIX_IDS.map((f) => fixInfo(f, t.rooms)),
        };
      }
      const d = await loadSchool(id);
      if (!d) return { error: `No processed data for school ${id} yet (state ${stateOf(id) ?? "unknown"}).` };
      return {
        ...schoolBrief(d, w),
        drivers_share: d.drivers,
        inputs: {
          outside_noise_dba: { ...tri(d.inputs.outside_noise_db), source: d.sources.outside_noise },
          indoor_noise_from_outside_dba: { ...tri(d.inputs.indoor_from_outside_db), source: "simulated (facade reduction is a literature range)" },
          m2_per_student: { ...tri(d.inputs.m2_per_student), source: d.sources.crowding },
        },
        flags: d.flags,
        where_fixes_could_help_most: d.fixes_help_most,
        fixes: BUILDING_FIX_IDS.map((f) => fixInfo(f)),
        note: "Room-level fixes (panels, ceiling tiles, lunch shifts) need the user's building twin (school_id my_building).",
      };
    }
    case "compare_schools": {
      const ids = (input.school_ids as string[]).slice(0, 5);
      const out = [];
      for (const id of ids) {
        const d = await loadSchool(id);
        out.push(d ? schoolBrief(d, w) : { id, error: "no data" });
      }
      return { schools: out };
    }
    case "simulate_fix":
    case "run_optimizer": {
      const id = String(input.school_id);
      if (id === MY_BUILDING) {
        const t = await ensureTwin();
        if (!t) return NO_TWIN;
        let chosen = ((input.fixes as string[]) ?? []).filter((f) => (TWIN_FIX_IDS as readonly string[]).includes(f));
        let spent = 0;
        if (name === "run_optimizer") {
          const each = (await twinPlan(w, [])).each;
          const cands: Candidate[] = TWIN_FIX_IDS.map((f) => ({ id: f, benefit: each[f] ?? 0, cost: costRange(f, t.rooms) }));
          const o = optimize(cands, Number(input.budget_usd ?? 0));
          chosen = o.chosen.map((c) => c.id);
          spent = o.spentMid;
        }
        const plan = await twinPlan(w, chosen);
        return {
          building: t.name, fixes: chosen.map((f) => ({ ...fixInfo(f, t.rooms), score_points_gained_alone: r1(plan.each[f] ?? 0) })),
          building_score_before: r1(toScore(plan.base.score)), building_score_after: r1(toScore(plan.combo.score)), meaning: "SenseTwin Score, lower = calmer", source: "simulated",
          ...(name === "run_optimizer" ? { budget_usd: input.budget_usd, estimated_spend_mid_usd: Math.round(spent), method: "free fixes first, then most points per dollar (mid cost)" } : {}),
        };
      }
      const d = await loadSchool(id);
      if (!d) return { error: `No processed data for school ${id}.` };
      ctx.onVisual({ kind: "school", id, name: d.name, lat: d.lat, lon: d.lon });
      const base = schoolFixScore(d, [], w);
      let chosen = ((input.fixes as string[]) ?? []).filter((f) => (BUILDING_FIX_IDS as readonly string[]).includes(f));
      if (name === "run_optimizer") {
        const cands: Candidate[] = BUILDING_FIX_IDS.map((f) => ({ id: f, benefit: base - schoolFixScore(d, [f], w), cost: costRange(f) }));
        chosen = optimize(cands, Number(input.budget_usd ?? 0)).chosen.map((c) => c.id);
      }
      return {
        school: d.name, fixes: chosen.map((f) => ({ ...fixInfo(f), score_points_gained_alone: r1(base - schoolFixScore(d, [f], w)) })),
        score_before: r1(toScore(base)), score_after: r1(toScore(schoolFixScore(d, chosen, w))), meaning: "SenseTwin Score, lower = calmer", source: "simulated (building level, median inputs)",
        note: "At building level only staggered passing and better windows can be modeled. For panels, ceiling tiles and lunch shifts the school needs a building twin.",
      };
    }
    case "find_calm_route": {
      const t = await ensureTwin();
      if (!t) return NO_TWIN;
      const a = findRoom(t.rooms, String(input.from)), b = findRoom(t.rooms, String(input.to));
      if (!a || !b) return { error: `Couldn't find ${!a ? input.from : input.to} on the user's map.`, some_rooms: t.rooms.filter((r) => r.reachable).slice(0, 30).map((r) => r.name) };
      const via = input.via ? findRoom(t.rooms, String(input.via)) : undefined;
      const p = periodOf(String(input.period));
      await call<Computed>({ type: "compute", period: p, weights: w, fixes: { panels: [], stagger: false, lunchSplit: false }, ...t.mr });
      const K = input.priority != null ? Math.round(Number(input.priority) * 20) : 12;
      const r = await call<RouteResult>({ type: "route", from: a.i, to: b.i, via: via?.i ?? null, K, spots: t.spots, avoid: (input.avoid as string[]) ?? [], period: p });
      if (r.none) return { error: "No hallway route connects these rooms on the user's map (a doorway may be missing)." };
      const text = `${a.name} → ${b.name}`;
      ctx.onVisual({ kind: "route", from: a.i, to: b.i, period: p, text });
      return {
        route: text, period: input.period,
        calm: { metres: Math.round(r.calm.m), walk_seconds: Math.round(r.calm.sec), route_score_0_100: r1(toScore(r.calm.avg)), worst_spot_score: r1(toScore(r.calm.peak)), percent_of_walk_time_in_high_load: Math.round(r.calm.highPct), passes: r.calm.passed.slice(0, 12) },
        shortest: { metres: Math.round(r.short.m), walk_seconds: Math.round(r.short.sec), route_score_0_100: r1(toScore(r.short.avg)), percent_of_walk_time_in_high_load: Math.round(r.short.highPct) },
        how_scored: "route score = SenseTwin Score averaged over walking time (crowded halls are slower, so they count longer); lower = calmer",
        source: "simulated", shown_on_map: true,
      };
    }
    case "plan_my_day": {
      const t = await ensureTwin();
      if (!t) return NO_TWIN;
      const names = (input.schedule as string[]) ?? [];
      const rooms = names.map((n) => findRoom(t.rooms, n));
      const legs = [];
      await call<Computed>({ type: "compute", period: 1, weights: w, fixes: { panels: [], stagger: false, lunchSplit: false }, ...t.mr });
      for (let i = 0; i + 1 < rooms.length; i++) {
        const a = rooms[i], b = rooms[i + 1];
        if (!a || !b) {
          legs.push({ from: names[i], to: names[i + 1], error: "room not found" });
          continue;
        }
        const r = await call<RouteResult>({ type: "route", from: a.i, to: b.i, via: null, K: 12, spots: t.spots, avoid: [], period: 1 });
        legs.push(r.none ? { from: a.name, to: b.name, error: "no hallway route" } : { from: a.name, to: b.name, metres: Math.round(r.calm.m), walk_seconds: Math.round(r.calm.sec), route_score_0_100: r1(toScore(r.calm.avg)), percent_of_walk_time_in_high_load: Math.round(r.calm.highPct) });
      }
      return { period: "passing", legs, source: "simulated", tip: "The My day page shows these with the bell schedule and quiet spots." };
    }
    case "list_my_spots": {
      const t = await ensureTwin();
      if (!t) return NO_TWIN;
      return { spots: t.spots.map((s) => ({ kind: s.kind, label: s.label, when: s.period === -1 ? "any time" : ["class", "passing", "lunch"][s.period], time: s.time })), source: "the user's own notes" };
    }
  }
  return { error: `Unknown tool ${name}` };
}
