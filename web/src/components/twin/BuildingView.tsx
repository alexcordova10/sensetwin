import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import * as Slider from "@radix-ui/react-slider";
import TwinCanvas, { type Marker, type Paths } from "./TwinCanvas";
import TryIt from "./TryIt";
import type { Floor3D, Place, StairLink } from "./Building3D";
const Building3D = lazy(() => import("./Building3D")); // three.js loads only when shown
import { Button, Panel, SourceTag } from "../ui";
import { call } from "../../lib/twin/client";
import { dataUrlToImageData, loadTwin, unpackNetwork } from "../../lib/twinstore";
import { loadUserData, modelReadings, saveUserData } from "../../lib/userdata";
import { fmtWalk, toScore } from "../../lib/score";
import { level, type Connector, type FloorTrip } from "../../lib/twin/floors";
import type { AvoidGroup } from "../../lib/twin/routing";
import { hasChanges, NO_FIXES, PERIOD_LABEL, type Fixes, type Period, type RoomValues, type Spot, type TwinData, type TwinRoom } from "../../lib/twin/model";
import { useProfile } from "../../store/profile";

/*
  The whole building at once: every floor on screen together (top floor first), colored by SenseTwin Score for the
  chosen time of day, with the same tools as a single floor:
  - Explore: click any room or hallway, on any floor, for its score, noise, echo and crowding.
  - Plan a route: From / To on any floors (or click rooms), Swap, Clear, Shortest <-> Calmest, avoid groups, click a
    hallway to block it, other ways to go (other staircases). The route is drawn on each floor it uses.
  - Your spots (quiet, loud, avoid) show on the maps and count in routes; blocks are saved like on a single floor.
  Elevators only with "I have elevator access" (an accommodation).
*/

type FloorView = {
  id: string; floor: string; plan: ImageData; W: number; H: number; lab: Int32Array; box: { x0: number; y0: number; x1: number; y1: number };
  grid: Uint16Array; gw: number; gh: number; f: number; scale: number; rooms: TwinRoom[]; connectors: Connector[]; place: Place | null;
};
type End = { id: string; i: number };
type Computed = { id: string; rooms: [number, RoomValues | null][]; cells: Float32Array; cellsL: Float32Array; load: number; baseLoad?: number };
type Trip = { calm: FloorTrip; short: FloorTrip; options: FloorTrip[] };
const NO_SPOTS: never[] = [];
const AVOID: { key: AvoidGroup; label: string }[] = [
  { key: "cafeteria", label: "Cafeteria" }, { key: "gym", label: "Gyms" }, { key: "mechanical", label: "Mechanical rooms" }, { key: "lobby", label: "Lobbies" },
];

export type FloorsRouteRequest = { from: End; to: End; period: Period };

export default function BuildingView({ ids, name, onOpenFloor, initial, onPlace }: { ids: string[]; name: string; onOpenFloor: (id: string) => void; initial?: FloorsRouteRequest | null; onPlace?: (id: string, place: Place | null) => void }) {
  const weights = useProfile((s) => s.profile.weights);
  const [floors, setFloors] = useState<FloorView[] | null>(null);
  const [comp, setComp] = useState<Map<string, Computed>>(new Map());
  const [stairCells, setStairCells] = useState<Map<string, (Connector & { cell: number })[]>>(new Map());
  const [period, setPeriod] = useState<Period>(initial?.period ?? 1);
  const [mode, setMode] = useState<"explore" | "route" | "try">("route");
  const [from, setFrom] = useState<End | null>(initial?.from ?? null);
  const [to, setTo] = useState<End | null>(initial?.to ?? null);
  const [K, setK] = useState(12);
  const [avoid, setAvoid] = useState<AvoidGroup[]>([]);
  const [elevator, setElevator] = useState(false);
  const [trip, setTrip] = useState<Trip | null | "none">(null);
  const [pick, setPick] = useState(0); // which way to show: 0 = the calm route, 1.. = other ways
  const [busy, setBusy] = useState(false);
  const [spots, setSpots] = useState<Record<string, Spot[]>>({}); // your spots per floor (incl. blocked hallways)
  const [info, setInfo] = useState<{ id: string; i: number; hall: boolean } | null>(null); // Explore selection
  const [view, setView] = useState<"3d" | "2d">("3d"); // the stacked 3D model with sound flow first
  // "Try it" changes: room changes are per floor; whole-building ones (busier halls, stagger, lunch) apply to every floor
  const [fixes, setFixes] = useState<Record<string, Fixes>>({});
  const [whole, setWhole] = useState<Fixes>({ ...NO_FIXES });
  const [tryRoom, setTryRoom] = useState<End | null>(null);

  // load every floor (and your spots on it) and hand them all to the routing worker
  useEffect(() => {
    let alive = true;
    (async () => {
      const out: (FloorView & { data: TwinData })[] = [];
      for (const id of ids) {
        const t = await loadTwin(id);
        if (!t) continue;
        const n = await unpackNetwork(t);
        out.push({
          id, floor: t.floor, plan: await dataUrlToImageData(t.planJpeg, t.W, t.H), W: t.W, H: t.H, lab: n.lab, box: buildingBox(n.lab, t.W, t.H), grid: n.grid, gw: n.w, gh: n.h, f: n.f, scale: n.scale, rooms: n.rooms, connectors: t.connectors ?? [], place: t.place ?? null,
          data: { grid: n.grid, disp: n.disp, width: n.width, w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms },
        });
        if (!alive) return;
      }
      out.sort((a, b) => level(b.floor) - level(a.floor)); // top floor first
      const r = await call<{ stairs: { id: string; cells: (Connector & { cell: number })[] }[] }>({
        type: "floorsInit",
        floors: out.map((f) => ({ id: f.id, floor: f.floor, data: f.data, connectors: f.connectors })),
      });
      const sp: Record<string, Spot[]> = {};
      for (const f of out) sp[f.id] = (await loadUserData(f.id)).spots;
      if (!alive) return;
      setSpots(sp);
      setStairCells(new Map(r.stairs.map((s) => [s.id, s.cells])));
      setFloors(out);
    })();
    return () => {
      alive = false;
    };
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // colors for the chosen time of day (with your own sound readings)
  useEffect(() => {
    if (!floors) return;
    (async () => {
      const readings: Record<string, Awaited<ReturnType<typeof modelReadings>>> = {};
      for (const f of floors) readings[f.id] = await modelReadings(f.id);
      const fx: Record<string, Fixes> = {};
      for (const f of floors) fx[f.id] = { ...(fixes[f.id] ?? NO_FIXES), busyHalls: whole.busyHalls, stagger: whole.stagger, lunchSplit: whole.lunchSplit };
      const r = await call<{ floors: Computed[] }>({ type: "floorsCompute", period, weights, readings, fixes: fx });
      setComp(new Map(r.floors.map((c) => [c.id, c])));
    })();
  }, [floors, period, weights, fixes, whole]);

  // the route, whenever both ends are chosen (or a setting changes)
  useEffect(() => {
    if (!floors || !from || !to || !comp.size) return setTrip(null);
    setBusy(true);
    call<{ calm: FloorTrip | null; short: FloorTrip | null; options: FloorTrip[]; none?: boolean }>({ type: "floorsRoute", from, to, K, period, elevator, avoid, spots })
      .then((r) => {
        setTrip(r.none || !r.calm || !r.short ? "none" : { calm: r.calm, short: r.short, options: r.options ?? [] });
        setPick(0);
      })
      .finally(() => setBusy(false));
  }, [floors, from, to, period, elevator, comp, K, avoid, spots]);

  // blocked hallways / your spots are saved per floor, exactly like on the single-floor view
  async function setFloorSpots(id: string, next: Spot[]) {
    setSpots((s) => ({ ...s, [id]: next }));
    const u = await loadUserData(id);
    await saveUserData(id, { ...u, spots: next });
  }

  const ways = trip && trip !== "none" ? [trip.calm, ...trip.options] : [];
  const shown = ways[pick] ?? null, short = trip && trip !== "none" ? trip.short : null;

  // Each floor's drawing inputs, rebuilt only when its colors, the route or your spots change (repainting is costly).
  const views = useMemo(() => {
    const m = new Map<string, { roomI: Map<number, number>; roomSLI: Map<number, number>; cells: Float32Array | null; paths: Paths; markers: Marker[] }>();
    const climbT = shown && shown.legs.length > 1 ? shown.via : null;
    const upT = shown && shown.legs.length > 1 ? level(shown.legs[1].floor) > level(shown.legs[0].floor) : false;
    for (const f of floors ?? []) {
      const c = comp.get(f.id);
      const onFloor = (t: FloorTrip | null) => (t?.legs ?? []).filter((l) => l.floorId === f.id).flatMap((l) => l.route.path);
      const usedStair = climbT ? (stairCells.get(f.id) ?? []).find((x) => x.name === climbT.name && x.kind === climbT.kind) : undefined;
      const startFloor = shown?.legs[0].floorId === f.id;
      const pin = (e: End | null) => { const r = e && e.id === f.id ? f.rooms.find((x) => x.i === e.i) : undefined; return r ? { x: r.cx, y: r.cy, name: r.name } : null; };
      const start = pin(from), dest = pin(to);
      const other = shown && shown.legs.length > 1 ? shown.legs[startFloor ? 1 : 0].floor : "";
      const stairName = climbT ? (climbT.kind === "elevator" ? "Elevator" : climbT.name.split(" (")[0]) : "";
      m.set(f.id, {
        roomI: new Map(f.rooms.map((r) => [r.id, r.i])),
        roomSLI: new Map((c?.rooms ?? []).filter(([, val]) => val).map(([i, val]) => [i, val!.SLI])),
        cells: c?.cells ?? null,
        paths: { calm: onFloor(shown), short: onFloor(short), alts: ways.filter((_, j) => j !== pick).map(onFloor).filter((p) => p.length) },
        markers: [
          ...(spots[f.id] ?? []).map((sp) => ({ x: sp.x, y: sp.y, glyph: sp.kind === "quiet" ? "Q" : sp.kind === "loud" ? "!" : sp.kind === "avoid" ? "✕" : sp.kind === "locker" ? "L" : "i", color: sp.kind === "quiet" ? "#2f7f6f" : sp.kind === "loud" ? "#b5651d" : sp.kind === "avoid" ? "#1c2327" : "#8b0aa5" })),
          ...(stairCells.get(f.id) ?? []).filter((x) => x !== usedStair).map((x) => ({ x: x.x, y: x.y, glyph: x.kind === "elevator" ? "E" : "S", color: "#6b6f80" })),
          ...(usedStair && climbT ? [{ x: usedStair.x, y: usedStair.y, glyph: climbT.kind === "elevator" ? "E" : upT ? "↑" : "↓", label: startFloor ? `${stairName}: go ${upT ? "up" : "down"} to floor ${other}` : `${stairName}: arrive from floor ${other}`, color: "#e8590c", big: true }] : []),
          ...(start ? [{ x: start.x, y: start.y, glyph: "A", label: start.name, color: "#0b7a4b", big: true }] : []),
          ...(dest ? [{ x: dest.x, y: dest.y, glyph: "B", label: dest.name, color: "#c2185b", big: true }] : []),
        ],
      });
    }
    return m;
  }, [floors, comp, trip, pick, from, to, stairCells, spots]); // eslint-disable-line react-hooks/exhaustive-deps

  const byFloor = useMemo(() => new Map((floors ?? []).map((f) => [f.id, f])), [floors]);
  const room = (e: End | null) => (e ? byFloor.get(e.id)?.rooms.find((r) => r.i === e.i) : undefined);
  const hasElevator = (floors ?? []).some((f) => f.connectors.some((c) => c.kind === "elevator"));
  // every routable room on every floor, labeled with its floor
  const allRooms = useMemo(() => (floors ?? []).flatMap((f) => f.rooms.filter((r) => r.reachable && !["hallway", "lobby", "outdoor"].includes(r.type)).map((r) => ({ id: f.id, i: r.i, label: `${r.name} · floor ${f.floor}` }))).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [floors]);
  const labelOf = (e: End | null) => (e ? allRooms.find((r) => r.id === e.id && r.i === e.i)?.label ?? "" : "");
  const endOf = (v: string) => { const r = allRooms.find((x) => x.label === v); return r ? { id: r.id, i: r.i } : null; };
  const blocked = Object.entries(spots).flatMap(([id, list]) => list.filter((sp) => sp.kind === "avoid").map((sp) => ({ id, sp })));

  function click(f: FloorView, k: number, x: number, y: number) {
    const g = f.grid[k];
    const r = f.rooms.find((rr) => rr.i === g);
    if (mode === "try") {
      if (r && !["hallway", "lobby", "outdoor", "unknown"].includes(r.type)) setTryRoom({ id: f.id, i: r.i });
      return;
    }
    const isHall = !r || r.type === "hallway" || r.type === "lobby";
    if (mode === "explore") return setInfo(r ? { id: f.id, i: r.i, hall: isHall } : null);
    if (isHall) {
      // click a hallway to block it (click the ✕ again to unblock)
      const mine = spots[f.id] ?? [];
      const near = mine.find((sp) => sp.kind === "avoid" && Math.hypot(sp.x - x, sp.y - y) < 20);
      if (near) return void setFloorSpots(f.id, mine.filter((sp) => sp !== near));
      call<{ r: number }>({ type: "floorsBlockRadius", floorId: f.id, cell: k }).then(({ r: rad }) =>
        setFloorSpots(f.id, [...mine, { id: crypto.randomUUID(), x, y, r: rad, kind: "avoid", period: -1, label: `Avoid here (floor ${f.floor})` }]));
      return;
    }
    if (!r || !r.reachable || r.type === "outdoor") return;
    const e = { id: f.id, i: r.i };
    if (!from || (from && to)) {
      setFrom(e);
      setTo(null);
    } else setTo(e);
  }

  // every floor for the stacked 3D model (rebuilt only when its colors or the route change)
  const floors3d = useMemo<Floor3D[]>(() => (floors ?? []).map((f) => {
    const c = comp.get(f.id), v = views.get(f.id);
    return {
      id: f.id, floor: f.floor, scale: f.scale, grid: f.grid, gw: f.gw, gh: f.gh, f: f.f, rooms: f.rooms,
      roomVals: new Map((c?.rooms ?? []).filter(([, x]) => x).map(([i, x]) => [i, { SLI: x!.SLI, L: x!.L }])),
      cells: c?.cells ?? null, cellsL: c?.cellsL ?? null,
      paths: v ? { calm: v.paths.calm, short: v.paths.short } : undefined,
      pins: (v?.markers ?? []).filter((m) => m.big).map((m) => ({ x: m.x, y: m.y, color: m.color })),
      selected: mode === "try" && tryRoom?.id === f.id ? tryRoom.i : mode === "explore" && info?.id === f.id ? info.i : null,
      connectors: f.connectors, place: f.place,
    };
  }), [floors, comp, views, mode, tryRoom, info]);
  // the staircase the route takes, drawn between the two floors
  const links = useMemo<StairLink[]>(() => {
    const calmT = trip && trip !== "none" ? trip.calm : null;
    if (!calmT || calmT.legs.length < 2 || !floors) return [];
    const at = (floorId: string, k: number | undefined) => {
      const f = floors.find((x) => x.id === floorId);
      return f && k != null ? { id: floorId, x: ((k % f.gw) + 0.5) * f.f, y: (Math.floor(k / f.gw) + 0.5) * f.f } : null;
    };
    const a = at(calmT.legs[0].floorId, calmT.legs[0].route.path.at(-1)), b = at(calmT.legs[1].floorId, calmT.legs[1].route.path[0]);
    return a && b ? [{ a, b }] : [];
  }, [trip, floors]);

  if (!floors) return <p className="text-muted" role="status">Loading every floor of {name}…</p>;
  const climb = shown && shown.legs.length > 1 ? shown.via : null;
  const up = shown && shown.legs.length > 1 ? level(shown.legs[1].floor) > level(shown.legs[0].floor) : false;
  const infoRoom = info ? byFloor.get(info.id)?.rooms.find((r) => r.i === info.i) : undefined;
  const infoVals = info ? (comp.get(info.id)?.rooms.find(([i]) => i === info.i)?.[1] ?? null) : null;
  // the "Try it" panel: room changes go to that room's floor, whole-building changes to every floor
  const tryFloor = tryRoom ? byFloor.get(tryRoom.id) : undefined;
  const tryR = tryRoom && tryFloor ? tryFloor.rooms.find((r) => r.i === tryRoom.i) ?? null : null;
  const combined: Fixes = { ...((tryRoom && fixes[tryRoom.id]) || NO_FIXES), busyHalls: whole.busyHalls, stagger: whole.stagger, lunchSplit: whole.lunchSplit };
  const loads = [...comp.values()];
  const anyChange = hasChanges(whole) || Object.values(fixes).some(hasChanges);
  const tryPanel = (
    <TryIt room={mode === "try" && tryR ? { ...tryR, name: `${tryR.name} (floor ${tryFloor!.floor})` } : null} fixes={combined} anyChange={anyChange}
      load={loads.length ? loads.reduce((a, c) => a + c.load, 0) / loads.length : undefined}
      baseLoad={loads.length ? loads.reduce((a, c) => a + (c.baseLoad ?? c.load), 0) / loads.length : undefined}
      setFixes={(next) => {
        setWhole({ ...NO_FIXES, busyHalls: next.busyHalls, stagger: next.stagger, lunchSplit: next.lunchSplit });
        if (!hasChanges(next)) setFixes({});
        else if (tryRoom) setFixes((x) => ({ ...x, [tryRoom.id]: { ...next, busyHalls: false, stagger: false, lunchSplit: false } }));
      }} />
  );

  return (
    <div className="flex flex-col gap-4" data-testid="building-view">
      {/* switches: time of day, then mode + 3D/2D kept together on one row (phones get short labels so it fits) */}
      <div className="flex flex-wrap items-center gap-2 text-sm sm:gap-3 sm:text-base [&_button]:whitespace-nowrap [&_button]:px-2 sm:[&_button]:px-3">
        <div role="radiogroup" aria-label="Time of day" className="flex border border-line overflow-hidden">
          {([0, 1, 2] as Period[]).map((p) => (
            <button key={p} role="radio" aria-checked={period === p} onClick={() => setPeriod(p)} className={`px-3 min-h-10 ${period === p ? "bg-accent text-on-accent" : "bg-surface"}`}>{PERIOD_LABEL[p]}</button>
          ))}
        </div>
        <div className="flex flex-nowrap items-center gap-2 sm:gap-3">
        <div role="radiogroup" aria-label="Mode" className="flex border border-line overflow-hidden">
          <button role="radio" aria-checked={mode === "explore"} onClick={() => setMode("explore")} className={`px-3 min-h-10 ${mode === "explore" ? "bg-ink text-surface" : "bg-surface"}`}>Explore</button>
          <button role="radio" aria-checked={mode === "route"} aria-label="Plan a route" onClick={() => setMode("route")} className={`px-3 min-h-10 ${mode === "route" ? "bg-ink text-surface" : "bg-surface"}`}><span className="sm:hidden">Route</span><span className="hidden sm:inline">Plan a route</span></button>
          <button role="radio" aria-checked={mode === "try"} aria-label="Try changes" onClick={() => setMode("try")} className={`px-3 min-h-10 ${mode === "try" ? "bg-ink text-surface" : "bg-surface"}`}><span className="sm:hidden">Try it</span><span className="hidden sm:inline">Try changes</span></button>
        </div>
        <div role="radiogroup" aria-label="View" className="flex border border-line overflow-hidden">
          {(["3d", "2d"] as const).map((v) => (
            <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)} className={`px-3 min-h-10 ${view === v ? "bg-ink text-surface" : "bg-surface"}`}>{v.toUpperCase()}</button>
          ))}
        </div>
        </div>
      </div>


      {view === "3d" ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_22rem] items-start">
          <Suspense fallback={<p className="text-muted" role="status">Loading 3D…</p>}>
            <Building3D floors={floors3d} links={links} onPlace={onPlace && ((id, pl) => { onPlace(id, pl); setFloors((fs) => fs && fs.map((f) => (f.id === id ? { ...f, place: pl } : f))); })}
              onPick={(id, k, x, y) => { const f = byFloor.get(id); if (f) click(f, k, x, y); }}
              label={`3D model of all floors of ${name}, colored by SenseTwin Score at ${PERIOD_LABEL[period].toLowerCase()}, with animated sound flow. ${mode === "try" ? "Click a room to change it." : mode === "route" ? "Click rooms to plan a route between floors; click a hallway to block it." : "Click a room or hallway for details."} Details are also in the panel above.`} />
          </Suspense>
          {tryPanel}
        </div>
      ) : (
        <>
          {mode === "try" && tryPanel}
          <div className={`grid gap-4 ${floors.length > 1 ? "xl:grid-cols-2" : ""}`}>
            {floors.map((f) => {
              const v = views.get(f.id)!;
              const sel = mode === "explore" ? (info?.id === f.id ? info.i : null) : mode === "try" ? (tryRoom?.id === f.id ? tryRoom.i : null) : from?.id === f.id ? from.i : to?.id === f.id ? to.i : null;
              return (
                <Panel key={f.id} className="flex flex-col gap-2" data-testid={`floor-${f.floor}`}>
                  <div className="flex justify-between items-baseline">
                    <h2 className="font-display text-xl">Floor {f.floor}</h2>
                    <button className="text-sm text-accent underline" onClick={() => onOpenFloor(f.id)}>Open floor {f.floor} on its own (edit, spots, readings)</button>
                  </div>
                  {/* show just the building (not the paper margins): crop to its outline, keeping clicks exact */}
                  <div className="relative w-full overflow-hidden border border-line bg-surface" style={{ aspectRatio: `${f.box.x1 - f.box.x0} / ${f.box.y1 - f.box.y0}` }}>
                    <div className="absolute" style={{ width: `${(100 * f.W) / (f.box.x1 - f.box.x0)}%`, left: `${(-100 * f.box.x0) / (f.box.x1 - f.box.x0)}%`, top: `${(-100 * f.box.y0) / (f.box.y1 - f.box.y0)}%` }}>
                      <TwinCanvas plan={f.plan} W={f.W} H={f.H} lab={f.lab} roomI={v.roomI} roomSLI={v.roomSLI} grid={f.grid} cells={v.cells} gw={f.gw} f={f.f}
                        paths={v.paths} spots={NO_SPOTS} markers={v.markers} lineScale={1.8} bare selected={sel} onCell={(k, x, y) => click(f, k, x, y)}
                        label={`Floor ${f.floor} of ${name}, colored by SenseTwin Score at ${PERIOD_LABEL[period].toLowerCase()}. ${mode === "route" ? "Click rooms to plan a route between floors; click a hallway to block it." : mode === "try" ? "Click a room to change it." : "Click a room or hallway for details."}`} />
                    </div>
                  </div>
                </Panel>
              );
            })}
          </div>
        </>
      )}

      {/* route / explore details go under the model, full width */}
      {mode === "route" ? (
        <Panel className="flex flex-col gap-3">
          <div className="grid gap-x-4 gap-y-2 items-end sm:grid-cols-2 xl:grid-cols-[1fr_1fr_auto_minmax(12rem,1fr)]">
            <datalist id="building-rooms">{allRooms.map((r) => <option key={`${r.id}-${r.i}`} value={r.label} />)}</datalist>
            {([["From", from, setFrom], ["To", to, setTo]] as const).map(([label, val, setter]) => (
              <label key={label} className="flex flex-col gap-1 text-sm">
                {label}
                <input list="building-rooms" defaultValue={labelOf(val)} key={`${label}-${val?.id}-${val?.i}`} onChange={(e) => { const v = endOf(e.target.value); if (v) setter(v); }} placeholder="Type a room or click it on any floor" className="min-h-11 px-3 border border-line bg-surface text-base" />
              </label>
            ))}
            <div className="flex gap-2">
              <Button variant="quiet" onClick={() => { setFrom(to); setTo(from); }}>Swap</Button>
              <Button variant="quiet" onClick={() => { setFrom(null); setTo(null); }}>Clear</Button>
            </div>
            <div>
              <div className="flex justify-between text-sm mb-1"><span>Shortest</span><span>Calmest</span></div>
              <Slider.Root className="relative flex items-center h-8" min={0} max={24} step={1} value={[K]} onValueChange={([v]) => setK(v)} aria-label="Priority: shortest to calmest">
                <Slider.Track className="relative h-2 flex-1 bg-sunk"><Slider.Range className="absolute h-2 bg-load-3" /></Slider.Track>
                <Slider.Thumb aria-label="Priority: shortest to calmest" className="block h-6 w-6 bg-accent border-2 border-surface shadow" />
              </Slider.Root>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-3" role="group" aria-label="Avoid going near">
              <span className="text-sm">Avoid going near:</span>
              {AVOID.map((a) => {
                const on = avoid.includes(a.key);
                return <button key={a.key} aria-pressed={on} onClick={() => setAvoid(on ? avoid.filter((x) => x !== a.key) : [...avoid, a.key])} className={`px-3 min-h-9 border text-sm ${on ? "bg-accent text-on-accent border-accent" : "border-line"}`}>{a.label}</button>;
              })}
            </div>
            <label className={`flex items-center gap-2 text-sm ${hasElevator ? "" : "text-muted"}`} title={hasElevator ? "" : "No elevators are marked for this building yet"}>
              <input type="checkbox" checked={elevator} disabled={!hasElevator} onChange={(e) => setElevator(e.target.checked)} />
              I have elevator access {hasElevator ? "" : "(no elevators marked yet)"}
            </label>
            <p className="text-xs text-muted sm:col-span-2 xl:col-span-4">Click rooms on any floor to set From and To. Click a hallway to block it.</p>
          </div>

          <div className="flex flex-col gap-2 min-w-0">
            {busy && <p className="text-sm text-muted" role="status">Finding the calmest way…</p>}
            {!from || !to ? (
              <p className="text-muted">{!from ? "Choose where you're starting: type a room or click it on any floor." : "Now choose where you're going, on any floor."}</p>
            ) : trip === "none" ? (
              <p className="text-sm text-accent" role="status">No route found between these rooms{elevator ? " by elevator" : ""}. {from.id !== to.id ? "The floors need a staircase marked with the same name on both (Stairs & elevators, on each floor)." : "A doorway may be missing on this floor, or a blocked hallway is in the way."}</p>
            ) : shown ? (
              <div className="flex flex-col gap-2" data-testid="floors-route">
                <h2 className="font-semibold">{room(from)?.name} (floor {byFloor.get(from.id)?.floor}) → {room(to)?.name} (floor {byFloor.get(to.id)?.floor})</h2>
                <p>{pick === 0 ? (K === 0 && !avoid.length ? "Your route" : "Calm route") : `Other way ${pick}`}: route score <strong className="tabular-nums">{Math.round(toScore(shown.avg))}/100</strong> · {Math.round(shown.m)} m · about {fmtWalk(shown.sec)} · {Math.round(shown.highPct)}% of the walking time in high-load spots <SourceTag kind="simulated" /></p>
                <ol className="text-sm list-decimal pl-5 flex flex-col gap-0.5">
                  {shown.legs.map((l, j) => (
                    <li key={j}>
                      Floor {l.floor}: {j === 0 ? room(from)?.name : climb?.name} → {j === shown.legs.length - 1 ? room(to)?.name : climb?.name} ({Math.round(l.route.m)} m, about {fmtWalk(l.route.sec)})
                      {j === 0 && climb && <span className="block">Take the <strong>{climb.name}</strong> {climb.kind === "elevator" ? "elevator" : up ? "up" : "down"} to floor {shown.legs[1].floor} (about {fmtWalk(climb.sec)})</span>}
                    </li>
                  ))}
                </ol>
                {short && <p className="text-sm text-muted">Shortest way (dashed): {Math.round(short.m)} m{short.legs.length > 1 ? ` via the ${short.via.name}` : ""}, route score {Math.round(toScore(short.avg))}/100.</p>}
                {ways.length > 1 && (
                  <div>
                    <strong className="text-sm">Ways to go</strong>
                    <ul className="text-sm flex flex-col gap-1 mt-1">
                      {ways.map((w, j) => (
                        <li key={j}>
                          <button aria-pressed={pick === j} onClick={() => setPick(j)} className={`text-left w-full px-2 py-1 border ${pick === j ? "border-accent bg-accent-soft" : "border-line"}`}>
                            {j === 0 ? "Calmest" : `Option ${j}`}{w.legs.length > 1 ? `: ${w.via.name.split(" (")[0]}` : ""} · score {Math.round(toScore(w.avg))} · {Math.round(w.m)} m · {fmtWalk(w.sec)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
            {blocked.length > 0 && (
              <div className="border-t border-line pt-2">
                <strong className="text-sm">Blocked hallways</strong>
                <ul className="text-sm">
                  {blocked.map(({ id, sp }, j) => (
                    <li key={sp.id} className="flex justify-between">✕ Block {j + 1} (floor {byFloor.get(id)?.floor}) <button className="text-accent underline" onClick={() => setFloorSpots(id, (spots[id] ?? []).filter((x) => x.id !== sp.id))}>Remove</button></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Panel>
      ) : mode === "explore" ? (
        <Panel className="flex flex-col gap-1" data-testid="building-explore">
          {infoRoom && infoVals ? (
            <>
              <h2 className="font-display text-xl">{infoRoom.name} <span className="text-base text-muted">· floor {byFloor.get(info!.id)?.floor} · {infoRoom.type.replace("_", " ")}</span></h2>
              <p>SenseTwin Score <strong className="tabular-nums">{Math.round(toScore(infoVals.SLI))}/100</strong> (likely {Math.round(toScore(infoVals.range.SLI[1]))}–{Math.round(toScore(infoVals.range.SLI[0]))}) at {PERIOD_LABEL[period].toLowerCase()} <SourceTag kind="simulated" /></p>
              <p className="text-sm">Noise about <strong className="tabular-nums">{Math.round(infoVals.L)} dBA</strong> · echo <strong className="tabular-nums">{infoVals.RT.toFixed(2)} s</strong> · crowding <strong className="tabular-nums">{infoVals.den.toFixed(2)}</strong> people per m²</p>
              <button className="self-start text-sm text-accent underline" onClick={() => onOpenFloor(info!.id)}>Open floor {byFloor.get(info!.id)?.floor} on its own for sound readings, spots and fixes</button>
            </>
          ) : (
            <p className="text-muted">Click any room or hallway, on any floor, to see its score, noise, echo and crowding for {PERIOD_LABEL[period].toLowerCase()}.</p>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

// The building's outline on the plan (every detected space), with a small margin.
function buildingBox(lab: Int32Array, W: number, H: number) {
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y += 2)
    for (let x = 0; x < W; x += 2)
      if (lab[y * W + x] > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 <= x0 || y1 <= y0) return { x0: 0, y0: 0, x1: W, y1: H };
  const m = Math.round(0.03 * Math.max(W, H));
  return { x0: Math.max(0, x0 - m), y0: Math.max(0, y0 - m), x1: Math.min(W, x1 + m), y1: Math.min(H, y1 + m) };
}
