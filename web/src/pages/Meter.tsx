import { useAccount } from "../store/account";
import RequireAccount from "../components/RequireAccount";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import Page from "./Page";
import { Button, Panel, SourceTag } from "../components/ui";
import { startLiveMeter, type LiveMeter, type LiveStats } from "../lib/audio";
import { loadCalibration, loadUserData, saveCalibration, saveUserData } from "../lib/userdata";
import { listTwins, loadTwin, unpackNetwork } from "../lib/twinstore";
import acoustics from "../data/acoustics.json";
import type { Period, TwinRoom } from "../lib/twin/model";
import { PERIOD_LABEL } from "../lib/twin/model";

/*
  Sound meter with a walkthrough. Live A-weighted level on this phone, analyzed on the device; no audio is kept.
  Optional: save the result to a room in your building twin, and calibrate against a real sound level meter.
*/

type Lvl = { range: [number, number]; source: "literature" | "assumption"; note?: string };
const T = (acoustics as unknown as { types: Record<string, { level_dba: Record<"class" | "passing" | "lunch", Lvl> }> }).types;
const COMPARE: { label: string; lvl: Lvl }[] = [
  { label: "Library (any time)", lvl: T.library.level_dba.class },
  { label: "Hallway during class", lvl: T.hallway.level_dba.class },
  { label: "Classroom during class", lvl: T.classroom.level_dba.class },
  { label: "Cafeteria at lunch", lvl: T.cafeteria.level_dba.lunch },
  { label: "Gym during PE", lvl: T.gym.level_dba.class },
  { label: "Hallway at passing time", lvl: T.hallway.level_dba.passing },
];
const SCALE_MIN = 30, SCALE_MAX = 100;
// Below ~20 dBA a phone can't tell sound from its own electronic noise, so we don't print a number.
const show = (v: number) => (v < 20 ? "< 20" : String(Math.round(v)));
const pct = (v: number) => `${Math.max(0, Math.min(100, ((v - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100))}%`;

export default function MeterPage() {
  return (
    <RequireAccount title="Sound meter">
      <Meter />
    </RequireAccount>
  );
}

function Meter() {
  const [step, setStep] = useState<"intro" | "live" | "done">("intro");
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cal, setCal] = useState(100);
  const meter = useRef<LiveMeter | null>(null);
  useEffect(() => {
    loadCalibration().then(setCal);
    return () => meter.current?.stop();
  }, []);

  async function start() {
    setErr(null);
    setStats(null);
    try {
      meter.current = await startLiveMeter(cal, setStats);
      setStep("live");
    } catch (e) {
      const name = (e as Error).name;
      setErr(name === "NotAllowedError" ? "denied" : name === "NotFoundError" ? "nomic" : "other");
    }
  }
  function stop() {
    meter.current?.stop();
    meter.current = null;
    setStep("done");
  }
  // stop automatically after 60 s so nobody leaves the microphone on by accident
  useEffect(() => {
    if (step === "live" && stats && stats.seconds >= 60) stop();
  }, [stats, step]);

  return (
    <Page title="Sound meter" lead="Measure how loud a place is with your phone. The sound is analyzed on this device and never recorded or uploaded.">
      <div className="flex flex-col gap-6">
        {step === "intro" && (
          <Panel className="flex flex-col gap-4">
            <h2 className="font-display text-xl">How to take a good reading</h2>
            <ol className="flex flex-col gap-3 list-decimal pl-5">
              <li><strong>Check the rules.</strong> Follow your school's rules about phones. Measure places, not people. Don't measure private conversations.</li>
              <li><strong>Allow the microphone</strong> when your browser asks. Nothing is recorded: every 1/8 second of sound becomes one number, and the sound itself is thrown away.</li>
              <li><strong>Hold the phone still</strong> at about chest height, at arm's length, screen facing you. Don't cover the bottom edge (the microphone), and don't put it in a pocket or case flap.</li>
              <li><strong>Stay quiet and wait 15–30 seconds</strong> so the average settles. The meter stops by itself after 60 seconds.</li>
              <li><strong>Compare places at the same time of day</strong> (for example, two hallways during the same passing period). Phones aren't calibrated, so differences between places are more trustworthy than the exact number.</li>
            </ol>
            <div><Button onClick={start}>Start the meter</Button></div>
            {err === "denied" && (
              <div role="alert" className="text-sm rounded-[var(--radius-sm)] bg-sunk p-3">
                <p className="font-semibold">The microphone is blocked for this site.</p>
                <p>iPhone (Safari): Settings → Apps → Safari → Microphone → Ask or Allow, then reload this page. Android (Chrome): tap the icon left of the address → Permissions → Microphone → Allow, then reload.</p>
              </div>
            )}
            {err === "nomic" && <p role="alert" className="text-sm">No microphone was found on this device.</p>}
            {err === "other" && <p role="alert" className="text-sm">The microphone couldn't start. Close other apps using it and try again.</p>}
          </Panel>
        )}

        {step !== "intro" && (
          <Panel className="flex flex-col gap-3" data-testid="meter">
            <p className="text-sm text-muted">{step === "live" ? `Listening… ${Math.floor(stats?.seconds ?? 0)} s` : `Finished: ${Math.round(stats?.seconds ?? 0)} s measured`}</p>
            <p className="font-display leading-none" aria-live="polite">
              <span className="text-6xl tabular-nums">{stats ? show(step === "live" ? stats.now : stats.leq) : "–"}</span>
              <span className="text-2xl"> dBA</span>
              <span className="block text-sm font-sans text-muted mt-1">{step === "live" ? "right now (approximate)" : "average over the reading (Leq, approximate)"}</span>
            </p>
            <div className="relative h-4 rounded-full bg-sunk overflow-hidden" aria-hidden="true">
              {stats && <div className="absolute inset-y-0 left-0 bg-load-5 transition-[width] duration-100" style={{ width: pct(stats.now) }} />}
            </div>
            {stats && (
              <dl className="grid grid-cols-4 gap-2 text-center text-sm">
                <div><dt className="text-muted">Average</dt><dd className="tabular-nums font-semibold">{show(stats.leq)}</dd></div>
                <div><dt className="text-muted">Loud moments (L10)</dt><dd className="tabular-nums font-semibold">{show(stats.l10)}</dd></div>
                <div><dt className="text-muted">Max</dt><dd className="tabular-nums font-semibold">{show(stats.max)}</dd></div>
                <div><dt className="text-muted">Min</dt><dd className="tabular-nums font-semibold">{show(stats.min)}</dd></div>
              </dl>
            )}
            <p><SourceTag kind="reading" /> <span className="text-xs text-muted">Can be off by roughly 5–10 dB unless you calibrate (below).</span></p>
            <div className="flex gap-2 flex-wrap">
              {step === "live" ? <Button onClick={stop}>Stop</Button> : <Button onClick={start}>Measure again</Button>}
            </div>
          </Panel>
        )}

        {step === "done" && stats && (stats.seconds >= 3 ? <SaveToRoom stats={stats} /> : <p className="text-sm">Measure for at least 3 seconds to save a reading.</p>)}

        <Panel>
          <h2 className="font-display text-xl mb-1">What's typical in schools</h2>
          <p className="text-sm text-muted mb-3">Ranges SenseTwin's model uses, from published school studies where available.</p>
          <div className="relative">
            <ul className="flex flex-col gap-2">
              {COMPARE.map((c) => (
                <li key={c.label} className="text-sm">
                  <div className="flex justify-between"><span>{c.label}</span><span className="tabular-nums">{c.lvl.range[0]}–{c.lvl.range[1]} dBA <SourceTag kind={c.lvl.source} /></span></div>
                  <div className="relative h-2 rounded-full bg-sunk"><div className="absolute inset-y-0 rounded-full bg-load-3" style={{ left: pct(c.lvl.range[0]), right: `calc(100% - ${pct(c.lvl.range[1])})` }} /></div>
                </li>
              ))}
            </ul>
            {stats && step === "done" && <div className="absolute top-0 bottom-0 w-0.5 bg-ink" style={{ left: pct(stats.leq) }} title="Your reading" aria-label={`Your reading: ${Math.round(stats.leq)} dBA`} />}
          </div>
        </Panel>

        <Calibrate cal={cal} setCal={(v) => { setCal(v); saveCalibration(v); }} lastDbfsLeq={stats ? stats.leq - cal : null} />
      </div>
    </Page>
  );
}

function SaveToRoom({ stats }: { stats: LiveStats }) {
  return <SaveToRoomInner stats={stats} />;
}

type Place = { kind: "room"; room: TwinRoom } | { kind: "spot"; room: TwinRoom; x: number; y: number };

// Where was this reading taken? Pick the floor, then tap the exact place on the plan: a room, or a spot in a hallway
// (hallway readings only change the map within about 10 m of that spot). Or choose a room from the list.
function SaveToRoomInner({ stats }: { stats: LiveStats }) {
  const [twins, setTwins] = useState<{ id: string; name: string; floor: string }[]>([]);
  const [twinId, setTwinId] = useState("");
  const [net, setNet] = useState<{ rooms: TwinRoom[]; disp: Uint16Array; w: number; f: number; W: number; H: number; plan: string } | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [period, setPeriod] = useState<Period>(0);
  const [saved, setSaved] = useState<string | null>(null);
  const buildingsVersion = useAccount((a) => a.buildingsVersion);
  useEffect(() => {
    listTwins().then((t) => {
      setTwins(t);
      if (t[0]) setTwinId((cur) => cur || t[0].id);
    }).catch(() => undefined);
  }, [buildingsVersion]);
  useEffect(() => {
    if (!twinId) return;
    setPlace(null);
    setSaved(null);
    loadTwin(twinId).then(async (t) => {
      if (!t) return;
      const n = await unpackNetwork(t);
      setNet({ rooms: n.rooms, disp: n.disp, w: n.w, f: n.f, W: t.W, H: t.H, plan: t.planJpeg });
    });
  }, [twinId]);
  if (!twins.length) return <Panel><p className="text-sm">To use this reading on your school's map, <Link to="/twin">add your building</Link> first.</p></Panel>;

  const byI = new Map((net?.rooms ?? []).map((r) => [r.i, r]));
  const listRooms = (net?.rooms ?? []).filter((r) => r.reachable && !["hallway", "lobby", "outdoor"].includes(r.type)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  function pick(e: React.MouseEvent<HTMLDivElement>) {
    if (!net) return;
    const b = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - b.left) / b.width) * net.W, y = ((e.clientY - b.top) / b.height) * net.H;
    const g = net.disp[Math.floor(y / net.f) * net.w + Math.floor(x / net.f)];
    const r = byI.get(g);
    if (!r || r.type === "outdoor") return setPlace(null);
    setPlace(r.type === "hallway" || r.type === "lobby" ? { kind: "spot", room: r, x, y } : { kind: "room", room: r });
    setSaved(null);
  }
  async function save() {
    if (!place) return;
    const u = await loadUserData(twinId);
    const at = new Date().toISOString();
    if (place.kind === "room") u.readings[`${place.room.id}_${period}`] = { L: stats.leq, l10: stats.l10, at, seconds: Math.round(stats.seconds) };
    else u.cellReadings = [...u.cellReadings, { x: place.x, y: place.y, period, L: stats.leq, at }];
    await saveUserData(twinId, u);
    setSaved(place.kind === "room" ? `${place.room.name} at ${PERIOD_LABEL[period].toLowerCase()}` : `this spot in ${place.room.name} at ${PERIOD_LABEL[period].toLowerCase()} (within about 10 m)`);
  }
  const marker = place && net ? (place.kind === "spot" ? { x: place.x, y: place.y } : { x: place.room.cx, y: place.room.cy }) : null;
  const t = twins.find((x) => x.id === twinId);
  const floors = twins.filter((x) => x.name === t?.name).sort((a, b) => a.floor.localeCompare(b.floor, undefined, { numeric: true }));
  const buildings = Array.from(new Set(twins.map((x) => x.name)));
  return (
    <Panel className="flex flex-col gap-3" data-testid="save-reading">
      <h2 className="font-semibold">Where did you take this reading?</h2>
      <div className="flex flex-wrap gap-2 items-end text-sm">
        {buildings.length > 1 && (
          <label className="flex flex-col">Building<select value={t?.name} onChange={(e) => setTwinId(twins.find((x) => x.name === e.target.value)!.id)} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">{buildings.map((b) => <option key={b}>{b}</option>)}</select></label>
        )}
        {floors.length > 1 && (
          <div role="tablist" aria-label="Floor" className="flex gap-1">
            {floors.map((f) => <button key={f.id} role="tab" aria-selected={f.id === twinId} onClick={() => setTwinId(f.id)} className={`px-3 min-h-11 rounded-full border ${f.id === twinId ? "bg-accent text-white border-accent" : "border-line"}`}>Floor {f.floor}</button>)}
          </div>
        )}
        <label className="flex flex-col">Or choose a room<select value={place?.kind === "room" ? place.room.i : ""} onChange={(e) => { const r = byI.get(Number(e.target.value)); setPlace(r ? { kind: "room", room: r } : null); setSaved(null); }} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface"><option value="">Choose…</option>{listRooms.map((r) => <option key={r.i} value={r.i}>{r.name}</option>)}</select></label>
        <label className="flex flex-col">Time of day<select value={period} onChange={(e) => setPeriod(Number(e.target.value) as Period)} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">{([0, 1, 2] as Period[]).map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}</select></label>
      </div>
      {net && (
        <div className="relative w-full overflow-hidden rounded-[var(--radius-sm)] border border-line cursor-crosshair" onClick={pick} data-testid="reading-plan" role="img" aria-label="Floor plan: tap where you took the reading">
          <img src={net.plan} alt="" className="block w-full h-auto select-none pointer-events-none" draggable={false} />
          {marker && <span className="absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full bg-accent border-2 border-white shadow" style={{ left: `${(100 * marker.x) / net.W}%`, top: `${(100 * marker.y) / net.H}%` }} aria-hidden="true" />}
        </div>
      )}
      <p className="text-sm" aria-live="polite">{place ? <>Selected: <strong>{place.kind === "spot" ? `a spot in ${place.room.name}` : place.room.name}</strong></> : "Tap the plan where you were standing, or choose a room."}</p>
      <div><Button onClick={save} disabled={!place}>Save reading</Button></div>
      {saved && <p role="status" className="text-sm">Saved to your account. The map now uses {Math.round(stats.leq)} dBA for {saved}.</p>}
    </Panel>
  );
}

function Calibrate({ cal, setCal, lastDbfsLeq }: { cal: number; setCal: (v: number) => void; lastDbfsLeq: number | null }) {
  const [ref, setRef] = useState("");
  return (
    <Panel>
      <details>
        <summary className="cursor-pointer font-semibold">Make it more accurate (calibrate this phone)</summary>
        <div className="mt-3 flex flex-col gap-2 text-sm">
          <p>Phones hear differently, so SenseTwin adds an offset to turn the microphone's level into dBA. The default ({100} dB) is a rough guess. To calibrate:</p>
          <ol className="list-decimal pl-5 flex flex-col gap-1">
            <li>Borrow a real sound level meter (a science or music teacher may have one) set to A-weighting.</li>
            <li>Find a steady sound (a fan, an air vent, or pink noise from a speaker), not talking or music.</li>
            <li>Hold both side by side and measure for 30 seconds with this meter.</li>
            <li>Type the real meter's average below and press Calibrate.</li>
          </ol>
          <div className="flex gap-2 items-end flex-wrap">
            <label className="flex flex-col">Real meter's reading (dBA)<input type="number" value={ref} onChange={(e) => setRef(e.target.value)} className="w-32 min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface" /></label>
            <Button variant="quiet" disabled={lastDbfsLeq == null || !ref} onClick={() => setCal(Math.round((Number(ref) - lastDbfsLeq!) * 10) / 10)}>Calibrate</Button>
            <Button variant="quiet" onClick={() => setCal(100)}>Reset</Button>
          </div>
          {lastDbfsLeq == null && <p className="text-muted">Take a reading first, then enter the real meter's number.</p>}
          <p className="text-muted">Current offset: {cal} dB. It's saved on this device and used for all your readings.</p>
        </div>
      </details>
    </Panel>
  );
}
