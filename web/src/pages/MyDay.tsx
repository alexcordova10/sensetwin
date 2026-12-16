import { useAccount } from "../store/account";
import RequireAccount from "../components/RequireAccount";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import Page from "./Page";
import { Button, EmptyState, Panel, SourceTag } from "../components/ui";
import { listTwins, loadTwin, unpackNetwork } from "../lib/twinstore";
import { BELL_PRESETS, DEFAULT_SCHEDULE, loadSchedule, loadUserData, modelReadings, saveSchedule, type BellPreset, type Block, type MySchedule } from "../lib/userdata";
import { call } from "../lib/twin/client";
import type { Period, RoomValues, Spot, TwinRoom } from "../lib/twin/model";
import { level, type FloorTrip } from "../lib/twin/floors";
import { useProfile } from "../store/profile";
import { fmtWalk, toScore } from "../lib/score";

/*
  My day: your classes in order -> a calm route for every class change (lunch conditions when heading to the
  cafeteria), with length, route score (SenseTwin Score averaged over the time spent on each part of the walk, higher = calmer), walking time,
  % of the walking time in high-load spots,
  the "leave 2-3 minutes early" comparison (an accommodation to ask about), and the nearest quiet spot.
  Works across floors: classes on different floors get a route via the calmest shared staircase.
  Everything is computed on this device from your saved building.
*/

// a room on one floor of the building
type Place = TwinRoom & { floorId: string; floor: string; label: string };
type Leg = {
  from: Place; to: Place; atLabel: string; period: Period;
  route: FloorTrip | null; early: FloorTrip | null; quiet: string | null;
};
type FloorsComputed = { floors: { id: string; rooms: [number, RoomValues | null][] }[] };

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

export default function MyDayPage() {
  return (
    <RequireAccount title="My day">
      <MyDay />
    </RequireAccount>
  );
}

function MyDay() {
  const weights = useProfile((s) => s.profile.weights);
  const navigate = useNavigate();
  const [twins, setTwins] = useState<{ id: string; name: string; floor: string }[] | null>(null);
  const [sched, setSched] = useState<MySchedule>(DEFAULT_SCHEDULE);
  const [rooms, setRooms] = useState<Place[]>([]);
  const [spots, setSpots] = useState<Record<string, Spot[]>>({});
  const [dayKey, setDayKey] = useState<string>("");
  const [legs, setLegs] = useState<Leg[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const buildingsVersion = useAccount((a) => a.buildingsVersion);

  useEffect(() => {
    listTwins().then(setTwins).catch(() => setTwins([]));
  }, [buildingsVersion]); // re-list when buildings arrive from your account
  useEffect(() => {
    loadSchedule().then((s) => {
      setSched(s);
      setLoaded(true);
    });
  }, []);

  const preset: BellPreset = sched.preset === "custom" && sched.custom ? sched.custom : BELL_PRESETS[sched.preset] ?? BELL_PRESETS.tjhsst;
  const dayKeys = Object.keys(preset.days);
  useEffect(() => {
    if (!dayKeys.includes(dayKey)) setDayKey(todayKey(preset) ?? dayKeys[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);
  const blocks = preset.days[dayKey]?.blocks ?? [];

  // The chosen building = every saved floor with the same name. Load all floors into the routing worker.
  const buildingName = twins?.find((t) => t.id === sched.twinId)?.name ?? twins?.[0]?.name;
  const floorIds = useMemo(() => (twins ?? []).filter((t) => t.name === buildingName).map((t) => t.id), [twins, buildingName]);
  useEffect(() => {
    if (!floorIds.length) return;
    (async () => {
      const floors = [], all: Place[] = [], sp: Record<string, Spot[]> = {};
      for (const id of floorIds) {
        const t = await loadTwin(id);
        if (!t) continue;
        const net = await unpackNetwork(t);
        floors.push({ id, floor: t.floor, data: { grid: net.grid, disp: net.disp, width: net.width, w: net.w, h: net.h, f: net.f, scale: net.scale, rooms: net.rooms }, connectors: t.connectors ?? [] });
        for (const r of net.rooms) all.push({ ...r, floorId: id, floor: t.floor, label: r.name });
        sp[id] = (await loadUserData(id)).spots;
      }
      await call({ type: "floorsInit", floors });
      // a name used on two floors gets the floor added, e.g. "Storage (floor 2)"
      const count = new Map<string, number>();
      for (const r of all) count.set(r.name, (count.get(r.name) ?? 0) + 1);
      for (const r of all) if ((count.get(r.name) ?? 0) > 1) r.label = `${r.name} (floor ${r.floor})`;
      setRooms(all);
      setSpots(sp);
    })();
  }, [floorIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (s: MySchedule) => {
    setSched(s);
    saveSchedule(s).catch(() => undefined);
    setLegs(null);
  };
  const routable = useMemo(() => rooms.filter((r) => r.reachable && r.type !== "hallway" && r.type !== "lobby" && r.type !== "outdoor").sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [rooms]);
  const roomFor = (b: Block) => sched.rooms[dayKey]?.[b.name] ?? (b.lunch ? routable.find((r) => r.type === "cafeteria")?.label ?? "" : "");
  const multiFloor = new Set(rooms.map((r) => r.floorId)).size > 1;
  const now = currentBlock(preset);

  async function plan() {
    setBusy(true);
    const seq = blocks.map((b) => ({ b, room: routable.find((r) => r.label === roomFor(b)) })).filter((x) => x.room);
    const out: Leg[] = [];
    const readings: Record<string, Awaited<ReturnType<typeof modelReadings>>> = {};
    for (const id of floorIds) readings[id] = await modelReadings(id); // your own readings replace estimates
    const computeAt = (p: Period) => call<FloorsComputed>({ type: "floorsCompute", period: p, weights, readings });
    const routeAt = (a: Place, b: Place, p: Period) =>
      call<{ calm: FloorTrip | null }>({ type: "floorsRoute", from: { id: a.floorId, i: a.i }, to: { id: b.floorId, i: b.i }, K: 12, period: p, spots }).then((r) => r.calm);
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i].room!, b = seq[i + 1].room!;
      if (a.i === b.i && a.floorId === b.floorId) continue;
      const p: Period = seq[i + 1].b.lunch || b.type === "cafeteria" ? 2 : 1;
      await computeAt(p);
      const r = await routeAt(a, b, p);
      // leaving 2-3 minutes early = walking while halls are still at "class time" conditions
      const c0 = await computeAt(0);
      const e = await routeAt(a, b, 0);
      // nearest quiet place on the destination's floor: your own quiet spots, then the calmest rooms there
      const vals = new Map(c0.floors.find((f) => f.id === b.floorId)?.rooms ?? []);
      const calmest = rooms.filter((x) => x.floorId === b.floorId && x.reachable && !["hallway", "lobby", "outdoor"].includes(x.type) && x.i !== b.i && vals.get(x.i)).sort((x, y) => vals.get(x.i)!.SLI - vals.get(y.i)!.SLI).slice(0, 5);
      const mine = (spots[b.floorId] ?? []).filter((s) => s.kind === "quiet").map((s) => ({ name: `${s.label} (yours)`, x: s.x, y: s.y }));
      const q = [...mine, ...calmest.map((qr) => ({ name: qr.label, x: qr.cx, y: qr.cy }))].sort((m, n) => Math.hypot(m.x - b.cx, m.y - b.cy) - Math.hypot(n.x - b.cx, n.y - b.cy))[0];
      out.push({ from: a, to: b, atLabel: `${seq[i + 1].b.start} ${seq[i + 1].b.name}`, period: p, route: r, early: e, quiet: q?.name ?? null });
    }
    setLegs(out);
    setBusy(false);
  }

  if (twins && !twins.length) {
    return (
      <Page title="My day" lead="Your classes in order, with a calm route for every class change and a quiet spot near each class.">
        <EmptyState title="Add your building first" action={<Link to="/twin" className="text-accent font-semibold">Add your building →</Link>}>
          My day needs a building twin (from your school's evacuation map). It's saved only in this browser.
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page title="My day" lead="Your classes in order, with a calm route for every class change and a quiet spot near each class. Saved only on this device." wide>
      <div className="grid gap-6 lg:grid-cols-[26rem_1fr] print:block">
        <div className="flex flex-col gap-4 print:hidden">
          <Panel className="flex flex-col gap-3">
            <label className="flex flex-col text-sm">Building
              <select value={buildingName ?? ""} onChange={(e) => update({ ...sched, twinId: twins?.find((t) => t.name === e.target.value)?.id })} className="min-h-11 px-2 border border-line bg-surface">
                {[...new Set((twins ?? []).map((t) => t.name))].map((n) => {
                  const nf = (twins ?? []).filter((t) => t.name === n).length;
                  return <option key={n} value={n}>{n}{nf > 1 ? ` (${nf} floors)` : ""}</option>;
                })}
              </select>
            </label>
            <label className="flex flex-col text-sm">Bell schedule
              <select value={sched.preset} onChange={(e) => update({ ...sched, preset: e.target.value, custom: e.target.value === "custom" ? sched.custom ?? structuredClone(BELL_PRESETS.generic_high_school) : sched.custom })} className="min-h-11 px-2 border border-line bg-surface">
                {Object.entries(BELL_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
                <option value="custom">My own schedule</option>
              </select>
            </label>
            <p className="text-xs text-muted">Source: {preset.source}</p>
            {now && <p className="text-sm bg-accent-soft p-2">Right now ({preset.days[now.day]?.label}): {now.text}</p>}
          </Panel>
          <Panel className="flex flex-col gap-3">
            <div role="tablist" aria-label="Day type" className="flex flex-wrap gap-2">
              {dayKeys.map((k) => <button key={k} role="tab" aria-selected={dayKey === k} onClick={() => { setDayKey(k); setLegs(null); }} className={`px-3 min-h-10 border ${dayKey === k ? "bg-accent text-on-accent border-accent" : "border-line"}`}>{preset.days[k].label}</button>)}
            </div>
            <datalist id="myday-rooms">{routable.map((r) => <option key={`${r.floorId}-${r.i}`} value={r.label}>{multiFloor ? `floor ${r.floor}` : undefined}</option>)}</datalist>
            <ol className="flex flex-col gap-2">
              {blocks.map((b, i) => (
                <li key={`${b.name}-${i}`} className="grid grid-cols-[5.5rem_1fr] gap-2 items-center text-sm">
                  <span className="tabular-nums">{b.start}–{b.end}<span className="block text-xs text-muted">{b.name}</span></span>
                  <input list="myday-rooms" aria-label={`Room for ${b.name}`} value={roomFor(b)} onChange={(e) => update({ ...sched, rooms: { ...sched.rooms, [dayKey]: { ...(sched.rooms[dayKey] ?? {}), [b.name]: e.target.value } } })} placeholder={b.lunch ? "Cafeteria (or where you eat)" : "Room"} className="min-h-10 px-2 border border-line bg-surface" />
                </li>
              ))}
            </ol>
            {sched.preset === "custom" && sched.custom && <CustomEditor preset={sched.custom} dayKey={dayKey} onChange={(c) => update({ ...sched, custom: c })} />}
            <Button onClick={plan} disabled={busy || !rooms.length || !loaded}>{busy ? "Planning…" : "Plan my day"}</Button>
          </Panel>
        </div>

        <div className="flex flex-col gap-3">
          {legs == null ? (
            <EmptyState title="Plan your class changes">Add the room for each period, then press “Plan my day”. Routes use the times of day from the bell schedule (passing period, or lunch when you're heading to the cafeteria).</EmptyState>
          ) : legs.length === 0 ? (
            <EmptyState title="Add at least two classes">Pick rooms from your building for two or more periods.</EmptyState>
          ) : (
            <>
              <div className="flex justify-between items-center print:hidden"><h2 className="font-display text-xl">{preset.days[dayKey]?.label}</h2><Button variant="quiet" onClick={() => window.print()}>Print</Button></div>
              <ol className="flex flex-col gap-3" data-testid="day-legs">
                {legs.map((l, i) => (
                  <li key={i}>
                    <Panel className="flex flex-col gap-1">
                      <h3 className="font-semibold">{l.atLabel}: {l.from.label} → {l.to.label} <span className="text-sm font-normal text-muted">({l.period === 2 ? "lunch" : "passing period"})</span></h3>
                      {l.route ? (
                        <>
                          <p className="text-sm">Route score <strong className="tabular-nums">{Math.round(toScore(l.route.avg))}/100</strong> · {Math.round(l.route.m)} m · about {fmtWalk(l.route.sec)} · {Math.round(l.route.highPct)}% of the walking time in high-load spots <SourceTag kind="simulated" /></p>
                          {l.route.legs.length > 1 && <p className="text-sm">Take the <strong>{l.route.via.name.split(" (")[0]}</strong> {l.route.via.kind === "elevator" ? "elevator" : level(l.to.floor) > level(l.from.floor) ? "up" : "down"} from floor {l.from.floor} to floor {l.to.floor}.</p>}
                          {l.early && l.route.highPct > 15 && (
                            <p className="text-sm text-muted">Leaving 2–3 minutes before the bell (empty halls) would cut high-load time {Math.round(l.route.highPct)}% → {Math.round(l.early.highPct)}%. This is an accommodation you can ask your school about.</p>
                          )}
                          {l.quiet && <p className="text-sm text-muted">Nearest quiet spot to {l.to.label}: {l.quiet}</p>}
                          <button className="self-start text-accent underline text-sm print:hidden" onClick={() => navigate("/twin", l.from.floorId === l.to.floorId && !multiFloor
                            ? { state: { open: l.from.floorId, route: { from: l.from.i, to: l.to.i, period: l.period } } }
                            : { state: { open: l.from.floorId, floorsRoute: { from: { id: l.from.floorId, i: l.from.i }, to: { id: l.to.floorId, i: l.to.i }, period: l.period } } })}>Show on map</button>
                        </>
                      ) : (
                        <p className="text-sm text-accent">No hallway route connects these rooms on your map. A doorway may be missing: fix it in My building → Edit plan.</p>
                      )}
                    </Panel>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </Page>
  );
}

function CustomEditor({ preset, dayKey, onChange }: { preset: BellPreset; dayKey: string; onChange: (p: BellPreset) => void }) {
  const day = preset.days[dayKey];
  if (!day) return null;
  const set = (blocks: Block[]) => onChange({ ...preset, days: { ...preset.days, [dayKey]: { ...day, blocks } } });
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Edit times for {day.label}</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {day.blocks.map((b, i) => (
          <li key={i} className="flex flex-wrap gap-1 items-center">
            <input aria-label="Block name" value={b.name} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="w-24 min-h-9 px-2 border border-line bg-surface" />
            <input aria-label="Start" type="time" value={b.start} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} className="min-h-9 px-1 border border-line bg-surface" />
            <input aria-label="End" type="time" value={b.end} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} className="min-h-9 px-1 border border-line bg-surface" />
            <label className="flex items-center gap-1"><input type="checkbox" checked={Boolean(b.lunch)} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, lunch: e.target.checked } : x)))} />lunch</label>
            <button className="text-accent" aria-label="Remove block" onClick={() => set(day.blocks.filter((_, j) => j !== i))}>✕</button>
          </li>
        ))}
      </ul>
      <button className="mt-2 text-accent underline" onClick={() => set([...day.blocks, { name: `Period ${day.blocks.length + 1}`, start: "08:00", end: "08:50" }])}>Add a block</button>
    </details>
  );
}

// Which day type is today (from the preset's week), and what's happening right now.
function todayKey(p: BellPreset): string | undefined {
  const wd = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date().getDay()];
  return p.week[wd];
}
function currentBlock(p: BellPreset): { day: string; text: string } | null {
  const day = todayKey(p);
  if (!day || !p.days[day]) return null;
  const t = new Date().getHours() * 60 + new Date().getMinutes();
  const bl = p.days[day].blocks;
  for (let i = 0; i < bl.length; i++) {
    if (t >= toMin(bl[i].start) && t < toMin(bl[i].end)) return { day, text: `${bl[i].name} (${bl[i].lunch ? "lunch" : "class time"})` };
    if (i + 1 < bl.length && t >= toMin(bl[i].end) && t < toMin(bl[i + 1].start)) return { day, text: `passing period before ${bl[i + 1].name}` };
  }
  return null;
}
