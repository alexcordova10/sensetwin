import { useAccount } from "../store/account";
import RequireAccount from "../components/RequireAccount";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import Page from "./Page";
import { Button, EmptyState, Panel, SourceTag } from "../components/ui";
import { listTwins, loadTwin, unpackNetwork } from "../lib/twinstore";
import { BELL_PRESETS, DEFAULT_SCHEDULE, loadSchedule, loadUserData, modelReadings, saveSchedule, type BellPreset, type Block, type MySchedule } from "../lib/userdata";
import { call, initTwin, type Computed, type RouteResult } from "../lib/twin/client";
import type { Period, Spot, TwinRoom } from "../lib/twin/model";
import { useProfile } from "../store/profile";
import { toScore } from "../lib/score";

/*
  My day: your classes in order -> a calm route for every class change (lunch conditions when heading to the
  cafeteria), with length, route score (average SenseTwin Score along the walk, higher = calmer), % of the walk in high-load spots,
  the "leave 2-3 minutes early" comparison (an accommodation to ask about), and the nearest quiet spot.
  Everything is computed on this device from your saved building; nothing is uploaded.
*/

type Leg = {
  from: TwinRoom; to: TwinRoom; atLabel: string; period: Period;
  route: RouteResult["calm"] | null; early: RouteResult["calm"] | null; quiet: string | null;
};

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
  const [rooms, setRooms] = useState<TwinRoom[]>([]);
  const [spots, setSpots] = useState<Spot[]>([]);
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

  // Load the chosen building into the routing worker.
  useEffect(() => {
    const id = sched.twinId ?? twins?.[0]?.id;
    if (!id) return;
    (async () => {
      const t = await loadTwin(id);
      if (!t) return;
      const net = await unpackNetwork(t);
      await initTwin({ grid: net.grid, disp: net.disp, width: net.width, w: net.w, h: net.h, f: net.f, scale: net.scale, rooms: net.rooms });
      setRooms(net.rooms);
      setSpots((await loadUserData(id)).spots);
    })();
  }, [sched.twinId, twins]);

  const update = (s: MySchedule) => {
    setSched(s);
    saveSchedule(s).catch(() => undefined);
    setLegs(null);
  };
  const routable = useMemo(() => rooms.filter((r) => r.reachable && r.type !== "hallway" && r.type !== "lobby").sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [rooms]);
  const roomFor = (b: Block) => sched.rooms[dayKey]?.[b.name] ?? (b.lunch ? routable.find((r) => r.type === "cafeteria")?.name ?? "" : "");
  const now = currentBlock(preset);

  async function plan() {
    setBusy(true);
    const seq = blocks.map((b) => ({ b, room: routable.find((r) => r.name === roomFor(b)) })).filter((x) => x.room);
    const out: Leg[] = [];
    const byPeriod = new Map<Period, Computed>();
    const mr = await modelReadings(sched.twinId ?? twins?.[0]?.id ?? ""); // your own readings replace estimates
    const ensure = async (p: Period) => {
      if (!byPeriod.has(p)) byPeriod.set(p, await call<Computed>({ type: "compute", period: p, weights, fixes: { panels: [], stagger: false, lunchSplit: false }, ...mr }));
      else await call<Computed>({ type: "compute", period: p, weights, fixes: { panels: [], stagger: false, lunchSplit: false }, ...mr });
      return byPeriod.get(p)!;
    };
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i].room!, b = seq[i + 1].room!;
      if (a.i === b.i) continue;
      const p: Period = seq[i + 1].b.lunch || b.type === "cafeteria" ? 2 : 1;
      await ensure(p);
      const r = await call<RouteResult>({ type: "route", from: a.i, to: b.i, via: null, K: 12, spots, avoid: [], period: p });
      // leaving 2-3 minutes early = walking while halls are still at "class time" conditions
      const c0 = await ensure(0);
      const e = await call<RouteResult>({ type: "route", from: a.i, to: b.i, via: null, K: 12, spots, avoid: [], period: 0 });
      const mine = spots.filter((s) => s.kind === "quiet").map((s) => ({ name: `${s.label} (yours)`, x: s.x, y: s.y }));
      const q = [...mine, ...c0.quiet.filter((qi) => qi !== b.i && qi !== a.i).map((qi) => rooms.find((x) => x.i === qi)!).filter(Boolean).map((qr) => ({ name: qr.name, x: qr.cx, y: qr.cy }))]
        .sort((m, n) => Math.hypot(m.x - b.cx, m.y - b.cy) - Math.hypot(n.x - b.cx, n.y - b.cy))[0];
      out.push({ from: a, to: b, atLabel: `${seq[i + 1].b.start} ${seq[i + 1].b.name}`, period: p, route: r.none ? null : r.calm, early: e.none ? null : e.calm, quiet: q?.name ?? null });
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
              <select value={sched.twinId ?? twins?.[0]?.id ?? ""} onChange={(e) => update({ ...sched, twinId: e.target.value })} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">
                {twins?.map((t) => <option key={t.id} value={t.id}>{t.name}, floor {t.floor}</option>)}
              </select>
            </label>
            <label className="flex flex-col text-sm">Bell schedule
              <select value={sched.preset} onChange={(e) => update({ ...sched, preset: e.target.value, custom: e.target.value === "custom" ? sched.custom ?? structuredClone(BELL_PRESETS.generic_high_school) : sched.custom })} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">
                {Object.entries(BELL_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
                <option value="custom">My own schedule</option>
              </select>
            </label>
            <p className="text-xs text-muted">Source: {preset.source}</p>
            {now && <p className="text-sm rounded-[var(--radius-sm)] bg-accent-soft p-2">Right now ({preset.days[now.day]?.label}): {now.text}</p>}
          </Panel>
          <Panel className="flex flex-col gap-3">
            <div role="tablist" aria-label="Day type" className="flex flex-wrap gap-2">
              {dayKeys.map((k) => <button key={k} role="tab" aria-selected={dayKey === k} onClick={() => { setDayKey(k); setLegs(null); }} className={`px-3 min-h-10 rounded-full border ${dayKey === k ? "bg-accent text-white border-accent" : "border-line"}`}>{preset.days[k].label}</button>)}
            </div>
            <datalist id="myday-rooms">{routable.map((r) => <option key={r.i} value={r.name} />)}</datalist>
            <ol className="flex flex-col gap-2">
              {blocks.map((b, i) => (
                <li key={`${b.name}-${i}`} className="grid grid-cols-[5.5rem_1fr] gap-2 items-center text-sm">
                  <span className="tabular-nums">{b.start}–{b.end}<span className="block text-xs text-muted">{b.name}</span></span>
                  <input list="myday-rooms" aria-label={`Room for ${b.name}`} value={roomFor(b)} onChange={(e) => update({ ...sched, rooms: { ...sched.rooms, [dayKey]: { ...(sched.rooms[dayKey] ?? {}), [b.name]: e.target.value } } })} placeholder={b.lunch ? "Cafeteria (or where you eat)" : "Room"} className="min-h-10 px-2 rounded-[var(--radius-sm)] border border-line bg-surface" />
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
                      <h3 className="font-semibold">{l.atLabel}: {l.from.name} → {l.to.name} <span className="text-sm font-normal text-muted">({l.period === 2 ? "lunch" : "passing period"})</span></h3>
                      {l.route ? (
                        <>
                          <p className="text-sm">Route score <strong className="tabular-nums">{Math.round(toScore(l.route.avg))}/100</strong> · {Math.round(l.route.m)} m · {Math.round(l.route.highPct)}% of the walk in high-load spots <SourceTag kind="simulated" /></p>
                          {l.early && l.route.highPct > 15 && (
                            <p className="text-sm text-muted">Leaving 2–3 minutes before the bell (empty halls) would cut high-load time {Math.round(l.route.highPct)}% → {Math.round(l.early.highPct)}%. This is an accommodation you can ask your school about.</p>
                          )}
                          {l.quiet && <p className="text-sm text-muted">Nearest quiet spot to {l.to.name}: {l.quiet}</p>}
                          <button className="self-start text-accent underline text-sm print:hidden" onClick={() => navigate("/twin", { state: { open: sched.twinId ?? twins?.[0]?.id, route: { from: l.from.i, to: l.to.i, period: l.period } } })}>Show on map</button>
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
            <input aria-label="Block name" value={b.name} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className="w-24 min-h-9 px-2 rounded border border-line bg-surface" />
            <input aria-label="Start" type="time" value={b.start} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} className="min-h-9 px-1 rounded border border-line bg-surface" />
            <input aria-label="End" type="time" value={b.end} onChange={(e) => set(day.blocks.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} className="min-h-9 px-1 rounded border border-line bg-surface" />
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
