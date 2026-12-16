import { useEffect, useMemo, useState } from "react";
import TwinCanvas, { type Marker, type Paths } from "./TwinCanvas";
import { Button, Panel, SourceTag } from "../ui";
import { call } from "../../lib/twin/client";
import { dataUrlToImageData, loadTwin, unpackNetwork } from "../../lib/twinstore";
import { modelReadings } from "../../lib/userdata";
import { fmtWalk, toScore } from "../../lib/score";
import { level, type Connector, type FloorTrip } from "../../lib/twin/floors";
import { PERIOD_LABEL, type Period, type RoomValues, type TwinData, type TwinRoom } from "../../lib/twin/model";
import { useProfile } from "../../store/profile";

/*
  The whole building at once: every floor on screen together (top floor first), colored by SenseTwin Score for the
  chosen time of day. Click a start room and a destination on ANY floor: the calm route is drawn on each floor it
  uses, with the staircase it takes. Elevators only with "I have elevator access" (an accommodation).
*/

type FloorView = {
  id: string; floor: string; plan: ImageData; W: number; H: number; lab: Int32Array; box: { x0: number; y0: number; x1: number; y1: number };
  grid: Uint16Array; gw: number; f: number; rooms: TwinRoom[]; connectors: Connector[];
};
type End = { id: string; i: number };
const NO_SPOTS: never[] = [];
type Computed = { id: string; rooms: [number, RoomValues | null][]; cells: Float32Array };

export type FloorsRouteRequest = { from: End; to: End; period: Period };

export default function BuildingView({ ids, name, onOpenFloor, initial }: { ids: string[]; name: string; onOpenFloor: (id: string) => void; initial?: FloorsRouteRequest | null }) {
  const weights = useProfile((s) => s.profile.weights);
  const [floors, setFloors] = useState<FloorView[] | null>(null);
  const [comp, setComp] = useState<Map<string, Computed>>(new Map());
  const [stairCells, setStairCells] = useState<Map<string, (Connector & { cell: number })[]>>(new Map());
  const [period, setPeriod] = useState<Period>(initial?.period ?? 1);
  const [from, setFrom] = useState<End | null>(initial?.from ?? null);
  const [to, setTo] = useState<End | null>(initial?.to ?? null);
  const [elevator, setElevator] = useState(false);
  const [trip, setTrip] = useState<{ calm: FloorTrip; short: FloorTrip } | null | "none">(null);
  const [busy, setBusy] = useState(false);

  // load every floor and hand them all to the routing worker
  useEffect(() => {
    let alive = true;
    (async () => {
      const out: (FloorView & { data: TwinData })[] = [];
      for (const id of ids) {
        const t = await loadTwin(id);
        if (!t) continue;
        const n = await unpackNetwork(t);
        out.push({
          id, floor: t.floor, plan: await dataUrlToImageData(t.planJpeg, t.W, t.H), W: t.W, H: t.H, lab: n.lab, box: buildingBox(n.lab, t.W, t.H), grid: n.grid, gw: n.w, f: n.f, rooms: n.rooms, connectors: t.connectors ?? [],
          data: { grid: n.grid, disp: n.disp, width: n.width, w: n.w, h: n.h, f: n.f, scale: n.scale, rooms: n.rooms },
        });
        if (!alive) return;
      }
      out.sort((a, b) => level(b.floor) - level(a.floor)); // top floor first
      const r = await call<{ stairs: { id: string; cells: (Connector & { cell: number })[] }[] }>({
        type: "floorsInit",
        floors: out.map((f) => ({ id: f.id, floor: f.floor, data: f.data, connectors: f.connectors })),
      });
      if (!alive) return;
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
      const r = await call<{ floors: Computed[] }>({ type: "floorsCompute", period, weights, readings });
      setComp(new Map(r.floors.map((c) => [c.id, c])));
    })();
  }, [floors, period, weights]);

  // the route, whenever both ends are chosen
  useEffect(() => {
    if (!floors || !from || !to || !comp.size) return setTrip(null);
    setBusy(true);
    call<{ calm: FloorTrip | null; short: FloorTrip | null; none?: boolean }>({ type: "floorsRoute", from, to, K: 12, period, elevator })
      .then((r) => setTrip(r.none || !r.calm || !r.short ? "none" : { calm: r.calm, short: r.short }))
      .finally(() => setBusy(false));
  }, [floors, from, to, period, elevator, comp]);


  // Each floor's drawing inputs, rebuilt only when its colors or the route change (repainting a floor is costly).
  const views = useMemo(() => {
    const m = new Map<string, { roomI: Map<number, number>; roomSLI: Map<number, number>; cells: Float32Array | null; paths: Paths; markers: Marker[] }>();
    const calmT = trip && trip !== "none" ? trip.calm : null, shortT = trip && trip !== "none" ? trip.short : null;
    const climbT = calmT && calmT.legs.length > 1 ? calmT.via : null;
    const upT = calmT && calmT.legs.length > 1 ? level(calmT.legs[1].floor) > level(calmT.legs[0].floor) : false;
    for (const f of floors ?? []) {
      const c = comp.get(f.id);
      const legs = (calmT?.legs ?? []).filter((l) => l.floorId === f.id), sLegs = (shortT?.legs ?? []).filter((l) => l.floorId === f.id);
      const usedStair = climbT ? (stairCells.get(f.id) ?? []).find((x) => x.name === climbT.name && x.kind === climbT.kind) : undefined;
      const startFloor = calmT?.legs[0].floorId === f.id;
      const pin = (e: End | null) => { const r = e && e.id === f.id ? f.rooms.find((x) => x.i === e.i) : undefined; return r ? { x: r.cx, y: r.cy, name: r.name } : null; };
      const start = pin(from), dest = pin(to);
      const other = calmT && calmT.legs.length > 1 ? calmT.legs[startFloor ? 1 : 0].floor : "";
      const stairName = climbT ? (climbT.kind === "elevator" ? "Elevator" : climbT.name.split(" (")[0]) : "";
      m.set(f.id, {
        roomI: new Map(f.rooms.map((r) => [r.id, r.i])),
        roomSLI: new Map((c?.rooms ?? []).filter(([, val]) => val).map(([i, val]) => [i, val!.SLI])),
        cells: c?.cells ?? null,
        paths: { calm: legs.flatMap((l) => l.route.path), short: sLegs.flatMap((l) => l.route.path) },
        markers: [
          ...(stairCells.get(f.id) ?? []).filter((x) => x !== usedStair).map((x) => ({ x: x.x, y: x.y, glyph: x.kind === "elevator" ? "E" : "S", color: "#6b6f80" })),
          ...(usedStair && climbT ? [{ x: usedStair.x, y: usedStair.y, glyph: climbT.kind === "elevator" ? "E" : upT ? "↑" : "↓", label: startFloor ? `${stairName}: go ${upT ? "up" : "down"} to floor ${other}` : `${stairName}: arrive from floor ${other}`, color: "#e8590c", big: true }] : []),
          ...(start ? [{ x: start.x, y: start.y, glyph: "A", label: start.name, color: "#0b7a4b", big: true }] : []),
          ...(dest ? [{ x: dest.x, y: dest.y, glyph: "B", label: dest.name, color: "#c2185b", big: true }] : []),
        ],
      });
    }
    return m;
  }, [floors, comp, trip, from, to, stairCells]);
  const byFloor = useMemo(() => new Map((floors ?? []).map((f) => [f.id, f])), [floors]);
  const room = (e: End | null) => (e ? byFloor.get(e.id)?.rooms.find((r) => r.i === e.i) : undefined);
  const hasElevator = (floors ?? []).some((f) => f.connectors.some((c) => c.kind === "elevator"));

  function click(f: FloorView, k: number) {
    const g = f.grid[k];
    const r = f.rooms.find((x) => x.i === g);
    if (!r || !r.reachable || r.type === "hallway" || r.type === "lobby" || r.type === "outdoor") return;
    const e = { id: f.id, i: r.i };
    if (!from || (from && to)) {
      setFrom(e);
      setTo(null);
    } else setTo(e);
  }

  if (!floors) return <p className="text-muted" role="status">Loading every floor of {name}…</p>;
  const calm = trip && trip !== "none" ? trip.calm : null, short = trip && trip !== "none" ? trip.short : null;
  const climb = calm && calm.legs.length > 1 ? calm.via : null;
  const up = calm && calm.legs.length > 1 ? level(calm.legs[1].floor) > level(calm.legs[0].floor) : false;

  return (
    <div className="flex flex-col gap-4" data-testid="building-view">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Time of day" className="flex border border-line overflow-hidden">
          {([0, 1, 2] as Period[]).map((p) => (
            <button key={p} role="radio" aria-checked={period === p} onClick={() => setPeriod(p)} className={`px-3 min-h-10 ${period === p ? "bg-accent text-on-accent" : "bg-surface"}`}>{PERIOD_LABEL[p]}</button>
          ))}
        </div>
        <label className={`flex items-center gap-2 text-sm ${hasElevator ? "" : "text-muted"}`} title={hasElevator ? "" : "No elevators are marked for this building yet"}>
          <input type="checkbox" checked={elevator} disabled={!hasElevator} onChange={(e) => setElevator(e.target.checked)} />
          I have elevator access {hasElevator ? "" : "(no elevators marked yet)"}
        </label>
        <span className="text-sm text-muted">{!from ? "Click a start room on any floor." : !to ? `From ${room(from)?.name} (floor ${byFloor.get(from.id)?.floor}). Now click a destination, on any floor.` : ""}</span>
        {(from || to) && <Button variant="quiet" onClick={() => { setFrom(null); setTo(null); }}>Clear</Button>}
      </div>

      {calm && from && to && (
        <Panel className="flex flex-col gap-2" data-testid="floors-route">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="font-semibold">{room(from)?.name} (floor {byFloor.get(from.id)?.floor}) → {room(to)?.name} (floor {byFloor.get(to.id)?.floor})</h2>
            <span>Route score <strong className="tabular-nums">{Math.round(toScore(calm.avg))}/100</strong> · {Math.round(calm.m)} m · about {fmtWalk(calm.sec)} · {Math.round(calm.highPct)}% of the walking time in high-load spots <SourceTag kind="simulated" /></span>
          </div>
          <ol className="text-sm list-decimal pl-5 flex flex-col gap-0.5">
            {calm.legs.map((l, j) => (
              <li key={j}>
                Floor {l.floor}: {j === 0 ? room(from)?.name : `${climb?.name}`} → {j === calm.legs.length - 1 ? room(to)?.name : climb?.name} ({Math.round(l.route.m)} m, about {fmtWalk(l.route.sec)})
                {j === 0 && climb && <span className="block">Take the <strong>{climb.name}</strong> {climb.kind === "elevator" ? "elevator" : up ? "up" : "down"} to floor {calm.legs[1].floor} (about {fmtWalk(climb.sec)})</span>}
              </li>
            ))}
          </ol>
          {short && Math.round(short.m) !== Math.round(calm.m) && <p className="text-sm text-muted">Shortest way: {Math.round(short.m)} m{short.legs.length > 1 ? ` via the ${short.via.name}` : ""}, route score {Math.round(toScore(short.avg))}/100.</p>}
        </Panel>
      )}
      {trip === "none" && <p className="text-sm text-accent" role="status">No route found between these rooms{elevator ? " by elevator" : ""}. {from && to && from.id !== to.id ? "The floors need a staircase marked with the same name on both." : "A doorway may be missing on this floor."}</p>}
      {busy && <p className="text-sm text-muted" role="status">Finding the calmest way…</p>}

      <div className={`grid gap-4 ${floors.length > 1 ? "xl:grid-cols-2" : ""}`}>
        {floors.map((f) => {
          const v = views.get(f.id)!;
          const sel = from?.id === f.id ? from.i : to?.id === f.id ? to.i : null;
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
                paths={v.paths} spots={NO_SPOTS} markers={v.markers} lineScale={1.8} bare selected={sel} onCell={(k) => click(f, k)} label={`Floor ${f.floor} of ${name}, colored by SenseTwin Score at ${PERIOD_LABEL[period].toLowerCase()}. Click rooms to plan a route between floors.`} />
                </div>
              </div>
            </Panel>
          );
        })}
      </div>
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
