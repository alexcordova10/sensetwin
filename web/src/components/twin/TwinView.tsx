import { useEffect, useMemo, useRef, useState } from "react";
import * as Slider from "@radix-ui/react-slider";
import TwinCanvas, { ROUTE_COLORS } from "./TwinCanvas";
import Twin3D, { localAffine } from "./Twin3D";
import { Button, Estimate, Panel, SourceTag } from "../ui";
import { call, initTwin, type Computed, type RouteResult } from "../../lib/twin/client";
import { DOOR, PERIOD_LABEL, type Fixes, type Period, type RoomValues, type Spot, type TwinData, type TwinRoom } from "../../lib/twin/model";
import type { AvoidGroup } from "../../lib/twin/routing";
import type { Affine } from "../../lib/georef";
import { useProfile } from "../../store/profile";
import type { SourceKind } from "../../lib/sources";
import SoundReading from "./SoundReading";
import type { Connector } from "../../lib/twin/floors";
import type { Marker } from "./TwinCanvas";
import { fmtWalk, toScore } from "../../lib/score";

/*
  The building twin: time of day, room/hallway details with ranges and sources, live fixes, calm routes with
  all controls (searchable From/Stop/To, swap, clear, shortest<->calmest, avoid chips, click-to-block, other
  ways, previous route, "route changed" note), "Watch it change", quiet spots, 2D/3D.
*/

type Props = {
  data: TwinData;
  plan: ImageData;
  W: number;
  H: number;
  lab: Int32Array;
  spots: Spot[];
  onSpots: (s: Spot[]) => void;
  // stairs / elevators on this floor (the same name on another floor connects them)
  connectors?: Connector[];
  onConnectors?: (c: Connector[]) => void;
  otherFloorNames?: { name: string; kind: Connector["kind"]; floors: string[] }[];
  readings?: Record<string, { L?: number; RT?: number }>;
  cellReadings?: { x: number; y: number; period: Period; L: number }[];
  georef?: Affine | null;
  floorIndex?: number;
  onEditPlan: () => void;
  onReading?: (target: { roomId?: number; x: number; y: number }, period: Period, r: { L: number; l10: number; RT?: number; seconds: number }) => void;
  initialRoute?: { from: number; to: number; period: Period } | null;
  extraPanel?: (ctx: { selected: TwinRoom | null; cell: number | null; period: Period }) => React.ReactNode;
};

const AVOID: { key: AvoidGroup; label: string }[] = [
  { key: "cafeteria", label: "Cafeteria" }, { key: "gym", label: "Gyms" }, { key: "mechanical", label: "Mechanical rooms" }, { key: "lobby", label: "Lobbies" },
];
const SRC: Record<string, SourceKind> = { literature: "literature", assumption: "assumption", reading: "reading", simulated: "simulated" };

export default function TwinView(p: Props) {
  const weights = useProfile((s) => s.profile.weights);
  const [ready, setReady] = useState(false);
  const [period, setPeriod] = useState<Period>(p.initialRoute?.period ?? 1);
  const [fixes, setFixes] = useState<Fixes>({ panels: [], stagger: false, lunchSplit: false });
  const [comp, setComp] = useState<Computed | null>(null);
  const [mode, setMode] = useState<"explore" | "route" | "spots" | "stairs">(p.initialRoute ? "route" : "explore");
  const [pendingSpot, setPendingSpot] = useState<{ x: number; y: number } | null>(null);
  const [view, setView] = useState<"2d" | "3d">("2d");
  const [selected, setSelected] = useState<number | null>(null);
  const [cell, setCell] = useState<number | null>(null);
  const [from, setFrom] = useState<number | null>(p.initialRoute?.from ?? null);
  const [to, setTo] = useState<number | null>(p.initialRoute?.to ?? null);
  const [via, setVia] = useState<number | null>(null);
  const [K, setK] = useState(12);
  const [avoid, setAvoid] = useState<AvoidGroup[]>([]);
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [showAlts, setShowAlts] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [note, setNote] = useState<string | null>(null);
  const [watch, setWatch] = useState<{ from: number; to: number; diffPct: number; byPeriod: boolean } | null>(null);
  const [timing, setTiming] = useState<{ compute?: number; route?: number }>({});
  const seqRef = useRef(0);

  const rooms = p.data.rooms;
  const byI = useMemo(() => new Map(rooms.map((r) => [r.i, r])), [rooms]);
  const roomI = useMemo(() => new Map(rooms.map((r) => [r.id, r.i])), [rooms]);
  const routable = useMemo(() => rooms.filter((r) => r.reachable && r.type !== "hallway" && r.type !== "lobby").sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [rooms]);

  // load the twin into the routing worker once (traffic sim + sound-leak distances are computed there, once)
  useEffect(() => {
    setReady(false);
    initTwin({ ...p.data, grid: p.data.grid.slice(), disp: p.data.disp.slice(), width: p.data.width.slice() }).then(() => setReady(true));
  }, [p.data]);

  // recompute the building when the time of day, profile, fixes or readings change (target <= 300 ms with reroute)
  useEffect(() => {
    if (!ready) return;
    const t = performance.now();
    call<Computed>({ type: "compute", period, weights, fixes, readings: p.readings ?? {}, cellReadings: p.cellReadings ?? [] }).then((c) => {
      setComp(c);
      setTiming((x) => ({ ...x, compute: Math.round(performance.now() - t) }));
    });
  }, [ready, period, weights, fixes, p.readings, p.cellReadings]);

  // reroute whenever anything that affects the route changes
  useEffect(() => {
    if (!comp || from == null || to == null) {
      setRoute(null);
      return;
    }
    const s = ++seqRef.current;
    const t = performance.now();
    call<RouteResult>({ type: "route", from, to, via, K, spots: p.spots, avoid, period }).then((r) => {
      if (s !== seqRef.current) return;
      setRoute(r);
      setTiming((x) => ({ ...x, route: Math.round(performance.now() - t) }));
    });
  }, [comp, from, to, via, K, avoid, p.spots, period]);

  const roomVals = useMemo(() => new Map(comp?.rooms.filter(([, v]) => v).map(([i, v]) => [i, v as RoomValues]) ?? []), [comp]);
  // memoized so the map only repaints when the routes really change (a new object every render repainted it constantly)
  const paths = useMemo(
    () => ({ calm: route?.calm?.path, short: route?.short?.path, alts: showAlts ? route?.alts?.map((a) => a.path) : [], ghost: route?.ghost }),
    [route, showAlts],
  );
  const roomSLI = useMemo(() => new Map([...roomVals].map(([i, v]) => [i, v.SLI])), [roomVals]);

  function onCell(k: number, x: number, y: number) {
    if (mode === "spots" || mode === "stairs") {
      setPendingSpot({ x, y });
      return;
    }
    const g = p.data.grid[k];
    const ri = p.data.disp[k] || (g !== DOOR ? g : 0);
    const isHall = g === DOOR || byI.get(g)?.type === "hallway" || byI.get(g)?.type === "lobby";
    if (mode === "route") {
      if (isHall && from != null && to != null) {
        // clicking a hallway blocks it (its full local width) for every route, including the shortest
        call<{ r: number }>({ type: "blockRadius", cell: k }).then(({ r }) => {
          p.onSpots([...p.spots, { id: crypto.randomUUID(), x, y, r, kind: "avoid", period: -1, label: "Avoid here" }]);
          setNote("Blocked that hallway (✕). Remove it under “Blocked hallways”.");
        });
        return;
      }
      const room = ri ? byI.get(ri) : null;
      if (!room || isHall || !room.reachable) {
        setNote("Pick a room (not a hallway) that is connected for routing.");
        return;
      }
      if (from == null || to != null) {
        setFrom(room.i);
        setTo(null);
        setNote(`From: ${room.name}. Now click the destination.`);
      } else {
        setTo(room.i);
        setNote("Click a hallway to block it, or pick new rooms.");
      }
      return;
    }
    if (isHall) {
      setCell(k);
      setSelected(g === DOOR ? null : g);
    } else {
      setCell(null);
      setSelected(ri || null);
    }
  }

  async function runWatch() {
    setNote("Looking for a trip that changes with the time of day…");
    const w = await call<{ from?: number; to?: number; diffPct?: number; byPeriod?: boolean }>({ type: "watch", weights });
    if (w.from == null) {
      setNote("In this building, no trip changed much between passing period and class time. That's an honest result: many buildings connect rooms only one sensible way.");
      return;
    }
    setWatch(w as { from: number; to: number; diffPct: number; byPeriod: boolean });
    setMode("route");
    setFrom(w.from);
    setTo(w.to!);
    setVia(null);
    setPeriod(1);
    setNote(null);
  }

  // ♪ markers where the user took sound readings (rooms at their centre; hallway readings where taken)
  const canvasSpots = useMemo(() => {
    const marks: Spot[] = [];
    for (const key of Object.keys(p.readings ?? {})) {
      const [rid, per] = key.split("_").map(Number);
      const r = rooms.find((x) => x.id === rid);
      if (r && per === period) marks.push({ id: `m${key}`, x: r.cx, y: r.cy, kind: "note", period: -1, label: "♪ reading" });
    }
    for (const c of p.cellReadings ?? []) if (c.period === period) marks.push({ id: `c${c.x},${c.y}`, x: c.x, y: c.y, kind: "note", period: -1, label: "♪ reading" });
    return [...p.spots, ...marks];
  }, [p.spots, p.readings, p.cellReadings, rooms, period]);

  // stairs / elevators on this floor, as small pins (labeled while editing them)
  const stairMarkers = useMemo<Marker[]>(() => (p.connectors ?? []).map((c) => ({ x: c.x, y: c.y, glyph: c.kind === "elevator" ? "E" : "S", color: "#6b6f80", label: mode === "stairs" ? c.name : undefined })), [p.connectors, mode]);

  const sel = selected != null ? byI.get(selected) ?? null : null;
  const selVals = selected != null ? roomVals.get(selected) : undefined;
  const blocked = p.spots.filter((s) => s.kind === "avoid");
  const affine = p.georef ?? localAffine(p.data.scale);

  if (!ready || !comp) return <p className="text-muted" role="status">Preparing the twin (foot traffic, sound paths)…</p>;

  return (
    <div className="flex flex-col gap-4" data-testid="twin-view">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Time of day" className="flex border border-line overflow-hidden">
          {([0, 1, 2] as Period[]).map((pp) => (
            <button key={pp} role="radio" aria-checked={period === pp} onClick={() => setPeriod(pp)} className={`px-3 min-h-10 ${period === pp ? "bg-accent text-on-accent" : "bg-surface"}`}>{PERIOD_LABEL[pp]}</button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Mode" className="flex border border-line overflow-hidden">
          <button role="radio" aria-checked={mode === "explore"} onClick={() => setMode("explore")} className={`px-3 min-h-10 ${mode === "explore" ? "bg-ink text-surface" : "bg-surface"}`}>Explore</button>
          <button role="radio" aria-checked={mode === "route"} onClick={() => setMode("route")} className={`px-3 min-h-10 ${mode === "route" ? "bg-ink text-surface" : "bg-surface"}`}>Plan a route</button>
          <button role="radio" aria-checked={mode === "spots"} onClick={() => setMode("spots")} className={`px-3 min-h-10 ${mode === "spots" ? "bg-ink text-surface" : "bg-surface"}`}>My spots</button>
          {p.onConnectors && <button role="radio" aria-checked={mode === "stairs"} onClick={() => setMode("stairs")} className={`px-3 min-h-10 ${mode === "stairs" ? "bg-ink text-surface" : "bg-surface"}`}>Stairs & elevators</button>}
        </div>
        <div role="radiogroup" aria-label="View" className="flex border border-line overflow-hidden">
          <button role="radio" aria-checked={view === "2d"} onClick={() => setView("2d")} className={`px-3 min-h-10 ${view === "2d" ? "bg-ink text-surface" : "bg-surface"}`}>2D</button>
          <button role="radio" aria-checked={view === "3d"} onClick={() => setView("3d")} className={`px-3 min-h-10 ${view === "3d" ? "bg-ink text-surface" : "bg-surface"}`}>3D</button>
        </div>
        <Button variant="quiet" onClick={runWatch}>Watch it change</Button>
        <Button variant="quiet" onClick={p.onEditPlan}>Edit plan</Button>
        {view === "2d" && (
          <span className="flex gap-1 ml-auto">
            <Button variant="quiet" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, z * 1.5))}>+</Button>
            <Button variant="quiet" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(1, z / 1.5))}>−</Button>
          </span>
        )}
      </div>
      {note && <p role="status" className="text-sm text-accent">{note}</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <div>
          {view === "2d" ? (
            <TwinCanvas
              plan={p.plan} W={p.W} H={p.H} lab={p.lab} roomI={roomI} roomSLI={roomSLI} grid={p.data.grid} cells={comp.cells} gw={p.data.w} f={p.data.f}
              paths={paths}
              spots={canvasSpots} selected={selected} zoom={zoom} onCell={onCell} markers={stairMarkers}
              label={`Floor plan colored by sensory load at ${PERIOD_LABEL[period].toLowerCase()}. ${mode === "route" ? "Click rooms to plan a route." : "Click a room or hallway for details."}`}
            />
          ) : (
            <Twin3D rooms={rooms} roomSLI={roomSLI} affine={affine} live={Boolean(p.georef)} floorIndex={p.floorIndex} route={route?.calm?.path} gw={p.data.w} f={p.data.f} onRoom={(i) => { setSelected(i); setMode("explore"); }} />
          )}
          <LoadKey />
          <p className="mt-1 text-xs text-muted">Recolor {timing.compute ?? "–"} ms · route {timing.route ?? "–"} ms · computed on this device</p>
        </div>

        <div className="flex flex-col gap-4">
          {mode === "stairs" && p.onConnectors ? (
            <StairsPanel connectors={p.connectors ?? []} others={p.otherFloorNames ?? []} pending={pendingSpot}
              onAdd={(c) => { p.onConnectors!([...(p.connectors ?? []), c]); setPendingSpot(null); }} onCancel={() => setPendingSpot(null)}
              onRemove={(id) => p.onConnectors!((p.connectors ?? []).filter((x) => x.id !== id))} />
          ) : mode === "spots" ? (
            <SpotsPanel spots={p.spots} pending={pendingSpot} onAdd={(sp) => { p.onSpots([...p.spots, sp]); setPendingSpot(null); }} onCancel={() => setPendingSpot(null)} onRemove={(id) => p.onSpots(p.spots.filter((x) => x.id !== id))} />
          ) : mode === "route" ? (
            <RoutePanel
              routable={routable} byI={byI} from={from} to={to} via={via} setFrom={setFrom} setTo={setTo} setVia={setVia} K={K} setK={setK}
              avoid={avoid} setAvoid={setAvoid} route={route} showAlts={showAlts} setShowAlts={setShowAlts} period={period}
              blocked={blocked} unblock={(id) => p.onSpots(p.spots.filter((s) => s.id !== id))} watch={watch} setPeriod={setPeriod}
            />
          ) : (
            <DetailsPanel sel={sel} vals={selVals} cell={cell} comp={comp} period={period} fixes={fixes} setFixes={setFixes}>
              {sel && p.onReading && (
                <SoundReading
                  key={`${sel.i}-${cell}-${period}`}
                  placeName={cell != null ? `${sel.name} (this spot)` : sel.name}
                  period={period}
                  existing={cell == null && p.readings?.[`${sel.id}_${period}`] ? { ...p.readings[`${sel.id}_${period}`], at: "" } : null}
                  onSave={(r) => {
                    const isHallSpot = cell != null;
                    const x = isHallSpot ? ((cell! % p.data.w) + 0.5) * p.data.f : sel.cx, y = isHallSpot ? (Math.floor(cell! / p.data.w) + 0.5) * p.data.f : sel.cy;
                    p.onReading!({ roomId: isHallSpot ? undefined : sel.id, x, y }, period, r);
                    setNote("Reading saved on this device. The map now uses it for this place and time.");
                  }}
                />
              )}
            </DetailsPanel>
          )}
          <Panel>
            <h2 className="font-semibold mb-2">Building-wide fixes</h2>
            <label className="flex items-start gap-2 mb-2"><input type="checkbox" className="mt-1.5" checked={fixes.stagger} onChange={(e) => setFixes({ ...fixes, stagger: e.target.checked })} /><span>Staggered passing periods <span className="text-sm text-muted block">free · fewer students in halls at once (assumption: −40% hallway crowding, −2 dB)</span></span></label>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1.5" checked={fixes.lunchSplit} onChange={(e) => setFixes({ ...fixes, lunchSplit: e.target.checked })} /><span>Split lunch into two shifts <span className="text-sm text-muted block">free · half as many in the cafeteria (assumption: −3 dB)</span></span></label>
          </Panel>
          <Panel>
            <h2 className="font-semibold mb-2">Quiet spots now</h2>
            <ul className="text-sm flex flex-col gap-1">
              {p.spots.filter((s) => s.kind === "quiet").map((s) => <li key={s.id}>{s.label} <span className="text-muted">(your spot)</span></li>)}
              {comp.quiet.map((i) => (
                <li key={i}>
                  <button className="text-accent underline text-left" onClick={() => { setSelected(i); setMode("explore"); }}>{byI.get(i)?.name}</button>{" "}
                  <span className="text-muted tabular-nums">score {Math.round(toScore(roomVals.get(i)?.SLI ?? 0))}/100</span>
                </li>
              ))}
            </ul>
          </Panel>
          {p.extraPanel?.({ selected: sel, cell, period })}
        </div>
      </div>
    </div>
  );
}

function LoadKey() {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <span className="flex items-center gap-2">calmer <span className="flex h-2.5 w-28 overflow-hidden" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <span key={i} className="flex-1" style={{ background: `var(--load-${i})` }} />)}</span> more overwhelming</span>
      <span className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-5 h-1.5 " style={{ background: ROUTE_COLORS.calm }} />calm route</span>
      <span className="flex items-center gap-1.5"><span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: ROUTE_COLORS.short }} />shortest</span>
    </div>
  );
}

function DetailsPanel({ sel, vals, cell, comp, period, fixes, setFixes, children }: { sel: TwinRoom | null; vals?: RoomValues; cell: number | null; comp: Computed; period: Period; fixes: Fixes; setFixes: (f: Fixes) => void; children?: React.ReactNode }) {
  if (!sel || !vals) {
    return (
      <Panel>
        <h2 className="font-semibold mb-1">Explore</h2>
        <p className="text-sm text-muted">Click any room or hallway to see its estimates for {PERIOD_LABEL[period].toLowerCase()}. Switch to “Plan a route” to find a calm way between rooms.</p>
      </Panel>
    );
  }
  const isHall = sel.type === "hallway" || sel.type === "lobby";
  const cellLoad = cell != null && comp.cells[cell] >= 0 ? comp.cells[cell] : null;
  const hasPanels = fixes.panels.includes(sel.i);
  return (
    <Panel className="flex flex-col gap-4">
      <div>
        <h2 className="font-display text-xl">{sel.name}</h2>
        <p className="text-sm text-muted">{sel.type.replace("_", " ")} · {Math.round(sel.area_m2)} m² <SourceTag kind="floorplan" /> {sel.guessed_door && <SourceTag kind="guessed" />}</p>
      </div>
      {isHall && cellLoad != null ? (
        <Estimate label="SenseTwin Score at this spot" value={toScore(cellLoad)} low={toScore(Math.min(100, cellLoad + (vals.range.SLI[1] - vals.SLI)))} high={toScore(Math.max(0, cellLoad - (vals.SLI - vals.range.SLI[0])))} unit="/100" min={0} max={100} source="simulated" />
      ) : (
        <Estimate label="SenseTwin Score" value={toScore(vals.SLI)} low={toScore(vals.range.SLI[1])} high={toScore(vals.range.SLI[0])} unit="/100" min={0} max={100} source={vals.measured ? "reading" : "simulated"} />
      )}
      <Estimate label={`Noise (${PERIOD_LABEL[period].toLowerCase()})`} value={vals.L} low={vals.range.L[0]} high={vals.range.L[1]} unit="dBA" min={30} max={95} source={SRC[vals.sources.noise]} />
      <Estimate label="Echo (RT60)" value={vals.RT} low={vals.range.RT[0]} high={vals.range.RT[1]} unit="s" min={0} max={Math.max(3, vals.range.RT[1] * 1.1)} digits={2} source={SRC[vals.sources.echo]} target={{ value: 0.6, label: "classroom target 0.6 s" }} />
      <p className="text-sm">Crowding: about <strong className="tabular-nums">{vals.den.toFixed(2)}</strong> people per m² <SourceTag kind={SRC[vals.sources.crowding]} /></p>
      {!isHall && (
        <label className="flex items-start gap-2 border-t border-line pt-3">
          <input type="checkbox" className="mt-1.5" checked={hasPanels} onChange={(e) => setFixes({ ...fixes, panels: e.target.checked ? [...fixes.panels, sel.i] : fixes.panels.filter((x) => x !== sel.i) })} />
          <span>Add acoustic wall panels here <span className="block text-sm text-muted">≈ 25% of floor area, NRC ~0.85. Echo and noise recompute live.</span></span>
        </label>
      )}
      {children}
    </Panel>
  );
}

function RoutePanel(props: {
  routable: TwinRoom[]; byI: Map<number, TwinRoom>; from: number | null; to: number | null; via: number | null;
  setFrom: (v: number | null) => void; setTo: (v: number | null) => void; setVia: (v: number | null) => void; K: number; setK: (k: number) => void;
  avoid: AvoidGroup[]; setAvoid: (a: AvoidGroup[]) => void; route: RouteResult | null; showAlts: boolean; setShowAlts: (b: boolean) => void; period: Period;
  blocked: Spot[]; unblock: (id: string) => void; watch: { from: number; to: number; diffPct: number; byPeriod: boolean } | null; setPeriod: (p: Period) => void;
}) {
  const { routable, byI, route } = props;
  const nameOf = (i: number | null) => (i == null ? "" : byI.get(i)?.name ?? "");
  const pick = (setter: (v: number | null) => void) => (name: string) => setter(routable.find((r) => r.name === name)?.i ?? null);
  const fields: [string, number | null, (v: number | null) => void][] = [["From", props.from, props.setFrom], ["Stop at (optional)", props.via, props.setVia], ["To", props.to, props.setTo]];
  const c = route && !route.none ? route.calm : null, s = route && !route.none ? route.short : null;
  return (
    <Panel className="flex flex-col gap-3">
      <h2 className="font-display text-xl">Calm route</h2>
      <datalist id="room-list">{routable.map((r) => <option key={r.i} value={r.name} />)}</datalist>
      {fields.map(([label, val, setter]) => (
        <label key={label} className="flex flex-col gap-1 text-sm">
          {label}
          <input list="room-list" defaultValue={nameOf(val)} key={`${label}-${val}`} onChange={(e) => pick(setter)(e.target.value)} placeholder="Type a room or click the map" className="min-h-11 px-3 border border-line bg-surface text-base" />
        </label>
      ))}
      <div className="flex gap-2">
        <Button variant="quiet" onClick={() => { const f = props.from; props.setFrom(props.to); props.setTo(f); }}>Swap</Button>
        <Button variant="quiet" onClick={() => { props.setFrom(null); props.setTo(null); props.setVia(null); }}>Clear</Button>
      </div>
      <div>
        <div className="flex justify-between text-sm mb-1"><span>Shortest</span><span>Calmest</span></div>
        <Slider.Root className="relative flex items-center h-8" min={0} max={24} step={1} value={[props.K]} onValueChange={([v]) => props.setK(v)} aria-label="Priority: shortest to calmest">
          <Slider.Track className="relative h-2 flex-1 bg-sunk"><Slider.Range className="absolute h-2 bg-load-3" /></Slider.Track>
          <Slider.Thumb aria-label="Priority: shortest to calmest" className="block h-6 w-6 bg-accent border-2 border-surface shadow" />
        </Slider.Root>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Avoid going near">
        <span className="text-sm w-full">Avoid going near:</span>
        {AVOID.map((a) => {
          const on = props.avoid.includes(a.key);
          return <button key={a.key} aria-pressed={on} onClick={() => props.setAvoid(on ? props.avoid.filter((x) => x !== a.key) : [...props.avoid, a.key])} className={`px-3 min-h-9 border text-sm ${on ? "bg-accent text-on-accent border-accent" : "border-line"}`}>{a.label}</button>;
        })}
      </div>
      {props.watch && (
        <div className="bg-accent-soft p-3 text-sm">
          <strong>Watch it change:</strong> this trip changes {props.watch.diffPct}% {props.watch.byPeriod ? "between passing period and class time" : "with your profile"}.
          <div className="flex gap-2 mt-2 flex-wrap">
            <Button variant="quiet" onClick={() => props.setPeriod(1)}>Passing period</Button>
            <Button variant="quiet" onClick={() => props.setPeriod(0)}>Class time</Button>
          </div>
        </div>
      )}
      {route?.none && <p className="text-sm text-accent">No route through hallways connects these rooms on this map. A doorway may be missing: fix it in “Edit plan”.</p>}
      {c && s && route && (
        <div className="flex flex-col gap-2" data-testid="route-result">
          <RouteRow label={props.K === 0 && !props.avoid.length ? "Your route" : "Calm route"} r={c} color={ROUTE_COLORS.calm} />
          <RouteRow label="Shortest route" r={s} color={ROUTE_COLORS.short} dashed />
          <p className="text-sm text-muted">Calm route is {Math.round(c.m - s.m)} m longer and {Math.max(0, s.avg - c.avg).toFixed(0)} points calmer on average. Route score = SenseTwin Score averaged over the time you spend on each part of the walk (crowded halls are slower, so they count for longer). Higher is calmer.</p>
          {route.onlyWay && <p className="text-sm bg-accent-soft p-2">There's no way around a hallway you blocked: it's the only hallway connecting these rooms, so the route still uses it.</p>}
          {c.passed.length > 0 && <p className="text-sm bg-accent-soft p-2">Last resort: this trip passes through {c.passed.join(", ")}: the map shows no hallway door for one of these rooms. If that's wrong, fix the doorway in “Edit plan”.</p>}
          {route.change && <p className={`text-sm p-2 ${route.change.changed ? "bg-accent-soft" : "text-muted"}`} role="status">{route.change.text}</p>}
          {route.alts.length ? (
            <div>
              <div className="flex justify-between items-center"><strong className="text-sm">Other ways to go</strong><label className="text-sm flex items-center gap-1"><input type="checkbox" checked={props.showAlts} onChange={(e) => props.setShowAlts(e.target.checked)} /> show</label></div>
              {route.alts.map((a, i) => <RouteRow key={i} label={`Option ${"AB"[i]} (${a.m >= c.m ? "+" : ""}${Math.round(a.m - c.m)} m)`} r={a} color={ROUTE_COLORS.alts[i % 2]} dashed />)}
              <p className="text-xs text-muted mt-1">Pick whichever feels best. Click a hallway on the map to block it.</p>
            </div>
          ) : (
            <p className="text-sm text-muted">No other reasonable way for this trip. Click a hallway to block it if you want to see a detour.</p>
          )}
        </div>
      )}
      {props.blocked.length > 0 && (
        <div className="border-t border-line pt-2">
          <strong className="text-sm">Blocked hallways</strong>
          <ul className="text-sm">{props.blocked.map((b, i) => <li key={b.id} className="flex justify-between">✕ Block {i + 1} <button className="text-accent underline" onClick={() => props.unblock(b.id)}>Remove</button></li>)}</ul>
        </div>
      )}
    </Panel>
  );
}

function RouteRow({ label, r, color, dashed }: { label: string; r: { m: number; sec: number; avg: number; peak: number; highPct: number }; color: string; dashed?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-3 text-sm items-baseline">
      <span className="flex items-center gap-2"><span aria-hidden="true" className={`inline-block w-6 ${dashed ? "border-t-2 border-dashed" : "h-1.5 "}`} style={dashed ? { borderColor: color } : { background: color }} />{label}</span>
      <span className="tabular-nums font-semibold">{Math.round(toScore(r.avg))}/100</span>
      <span className="text-muted col-span-2 tabular-nums">{Math.round(r.m)} m · about {fmtWalk(r.sec)} · lowest spot {Math.round(toScore(r.peak))} · {Math.round(r.highPct)}% of the walking time in high-load spots <SourceTag kind="simulated" /></span>
    </div>
  );
}

const SPOT_KINDS: { key: Spot["kind"]; label: string; help: string }[] = [
  { key: "quiet", label: "Quiet spot", help: "Shown first in your quiet spots" },
  { key: "loud", label: "Loud spot", help: "Calm routes steer around it (within ~12 m) at that time" },
  { key: "locker", label: "My locker", help: "" },
  { key: "note", label: "Note", help: "" },
  { key: "avoid", label: "Avoid here", help: "Blocks routes through this spot" },
];

function SpotsPanel({ spots, pending, onAdd, onCancel, onRemove }: { spots: Spot[]; pending: { x: number; y: number } | null; onAdd: (s: Spot) => void; onCancel: () => void; onRemove: (id: string) => void }) {
  const [kind, setKind] = useState<Spot["kind"]>("quiet");
  const [label, setLabel] = useState("");
  const [period, setPeriodV] = useState<-1 | Period>(-1);
  const [time, setTime] = useState("");
  return (
    <Panel className="flex flex-col gap-3">
      <h2 className="font-display text-xl">My spots</h2>
      {pending ? (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); onAdd({ id: crypto.randomUUID(), x: pending.x, y: pending.y, kind, label: label || SPOT_KINDS.find((k) => k.key === kind)!.label, period, time: time || undefined, r: kind === "avoid" ? 7 : undefined }); setLabel(""); setTime(""); }}>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-semibold">What is it?</legend>
            {SPOT_KINDS.map((k) => (
              <label key={k.key} className="flex items-start gap-2 text-sm"><input type="radio" name="kind" checked={kind === k.key} onChange={() => setKind(k.key)} className="mt-1" /><span>{k.label}{k.help && <span className="block text-xs text-muted">{k.help}</span>}</span></label>
            ))}
          </fieldset>
          <label className="flex flex-col text-sm">Label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. bench by the art room" className="min-h-10 px-3 border border-line bg-surface" /></label>
          <label className="flex flex-col text-sm">When
            <select value={period} onChange={(e) => setPeriodV(Number(e.target.value) as -1 | Period)} className="min-h-10 px-2 border border-line bg-surface">
              <option value={-1}>Any time</option><option value={0}>Class time</option><option value={1}>Passing period</option><option value={2}>Lunch</option>
            </select>
          </label>
          <label className="flex flex-col text-sm">Clock time (optional)<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="min-h-10 px-3 border border-line bg-surface" /></label>
          <div className="flex gap-2"><Button type="submit">Add spot</Button><Button type="button" variant="quiet" onClick={onCancel}>Cancel</Button></div>
        </form>
      ) : (
        <p className="text-sm text-muted">Click the map where the spot is: a quiet corner, a loud spot, your locker… Saved only on this device.</p>
      )}
      {spots.length > 0 && (
        <ul className="text-sm divide-y divide-line border-t border-line">
          {spots.map((s) => (
            <li key={s.id} className="flex justify-between gap-2 py-1.5">
              <span>{SPOT_KINDS.find((k) => k.key === s.kind)?.label}: {s.label}<span className="text-muted"> · {s.period === -1 ? "any time" : PERIOD_LABEL[s.period].toLowerCase()}{s.time ? ` · ${s.time}` : ""}</span></span>
              <button className="text-accent underline" onClick={() => onRemove(s.id)} aria-label={`Remove ${s.label}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// Mark where stairs and elevators are on this floor. Use the SAME name on every floor a staircase serves.
function StairsPanel({ connectors, others, pending, onAdd, onCancel, onRemove }: { connectors: Connector[]; others: { name: string; kind: Connector["kind"]; floors: string[] }[]; pending: { x: number; y: number } | null; onAdd: (c: Connector) => void; onCancel: () => void; onRemove: (id: string) => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Connector["kind"]>("stairs");
  const missing = others.filter((o) => !connectors.some((c) => c.name === o.name && c.kind === o.kind));
  return (
    <Panel className="flex flex-col gap-3" data-testid="stairs-panel">
      <h2 className="font-display text-xl">Stairs & elevators</h2>
      <p className="text-sm text-muted">Routes between floors go through these. Click the map where a staircase or elevator meets the hallway, and give it the same name on every floor it serves.</p>
      {pending ? (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd({ id: crypto.randomUUID(), name: name.trim(), kind, x: pending.x, y: pending.y }); setName(""); }}>
          <label className="flex flex-col text-sm">Name
            <input list="stair-names" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. West stair" className="min-h-10 px-3 border border-line bg-surface" autoFocus />
            <datalist id="stair-names">{others.map((o) => <option key={o.kind + o.name} value={o.name}>{`on floor ${o.floors.join(", ")}`}</option>)}</datalist>
          </label>
          <fieldset className="flex gap-4 text-sm">
            <legend className="sr-only">Kind</legend>
            <label className="flex items-center gap-1"><input type="radio" checked={kind === "stairs"} onChange={() => setKind("stairs")} />Stairs</label>
            <label className="flex items-center gap-1"><input type="radio" checked={kind === "elevator"} onChange={() => setKind("elevator")} />Elevator</label>
          </fieldset>
          <div className="flex gap-2"><Button type="submit" disabled={!name.trim()}>Add</Button><Button type="button" variant="quiet" onClick={onCancel}>Cancel</Button></div>
        </form>
      ) : (
        <p className="text-sm">Click the map to add one.</p>
      )}
      {missing.length > 0 && <p className="text-sm">Marked on other floors but not this one: {missing.map((o) => o.name).join(", ")}</p>}
      {connectors.length > 0 && (
        <ul className="text-sm divide-y divide-line border-t border-line">
          {connectors.map((c) => (
            <li key={c.id} className="flex justify-between gap-2 py-1.5">
              <span>{c.kind === "elevator" ? "Elevator" : "Stairs"}: {c.name}</span>
              <button className="text-accent underline" onClick={() => onRemove(c.id)} aria-label={`Remove ${c.name}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
