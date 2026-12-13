import { useAccount } from "../store/account";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import Page from "./Page";
import { Button, EmptyState, Panel, SourceTag } from "../components/ui";
import { listTwins, loadTwin, unpackNetwork } from "../lib/twinstore";
import { modelReadings } from "../lib/userdata";
import { call, initTwin } from "../lib/twin/client";
import { BUILDING_FIX_IDS, FIXES, TWIN_FIX_IDS, costRange, fmtUSD, nationalParts, optimize, type Candidate } from "../lib/fixes";
import { loadSchool, loadSearch, searchSchools, STATE_NAMES, type SchoolDetail, type SearchRow } from "../lib/schools";
import { personalScore } from "../lib/personal";
import { useProfile } from "../store/profile";
import { toScore } from "../lib/score";
import type { TwinRoom } from "../lib/twin/model";

/*
  Fix planner: toggle fixes and watch the physics recompute; or give a budget and get the plan with the most benefit
  per dollar (free fixes first). Two scales:
  - My building (twin): every fix runs through the room physics for class time, passing period and lunch.
  - A school (national map): only fixes the building-level data can represent (staggered passing, better windows).
  Costs are rough estimates ("ESTIMATE – verify").
*/

type Target = { kind: "twin"; id: string } | { kind: "school"; id: string };

export default function Optimizer() {
  const weights = useProfile((s) => s.profile.weights);
  const [params] = useSearchParams();
  const [twins, setTwins] = useState<{ id: string; name: string; floor: string }[]>([]);
  const [target, setTarget] = useState<Target | null>(params.get("school") ? { kind: "school", id: params.get("school")! } : null);

  const buildingsVersion = useAccount((a) => a.buildingsVersion);
  useEffect(() => {
    listTwins().then((t) => {
      setTwins(t);
      if (!params.get("school") && t.length) setTarget((cur) => cur ?? { kind: "twin", id: t[0].id });
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildingsVersion]);

  return (
    <Page title="Fix planner" lead="Pick fixes by how much they help per dollar. Free fixes, like staggered passing periods, come first. Costs are rough estimates to verify." wide>
      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <Panel className="flex flex-col gap-3 self-start">
          <h2 className="font-semibold">What are you planning for?</h2>
          {twins.length > 0 && (
            <label className="flex flex-col text-sm">My building (room by room)
              <select value={target?.kind === "twin" ? target.id : ""} onChange={(e) => e.target.value && setTarget({ kind: "twin", id: e.target.value })} className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">
                <option value="">Choose…</option>
                {twins.map((t) => <option key={t.id} value={t.id}>{t.name}, floor {t.floor}</option>)}
              </select>
            </label>
          )}
          <SchoolPicker onPick={(id) => setTarget({ kind: "school", id })} />
          {!twins.length && <p className="text-sm text-muted">For room-by-room fixes (panels, ceiling tiles, lunch shifts), <Link to="/twin">add your building</Link>.</p>}
        </Panel>
        <div>
          {!target ? (
            <EmptyState title="Choose a building or a school">Pick your building twin for room-by-room fixes, or search a school for building-level fixes.</EmptyState>
          ) : target.kind === "twin" ? (
            <TwinPlanner key={target.id} id={target.id} weights={weights} />
          ) : (
            <SchoolPlanner key={target.id} id={target.id} weights={weights} />
          )}
        </div>
      </div>
    </Page>
  );
}

function SchoolPicker({ onPick }: { onPick: (id: string) => void }) {
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [q, setQ] = useState("");
  const [st, setSt] = useState("VA");
  useEffect(() => {
    loadSearch(st).then(setRows).catch(() => setRows([]));
  }, [st]);
  const hits = useMemo(() => searchSchools(rows, q, 6), [rows, q]);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex gap-2 items-end">
        <label className="flex flex-col flex-1">Or a school (building level)
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="School name or city" className="min-h-11 px-3 rounded-[var(--radius-sm)] border border-line bg-surface" />
        </label>
        <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="State" className="min-h-11 px-2 rounded-[var(--radius-sm)] border border-line bg-surface">
          {Object.keys(STATE_NAMES).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      {q && <ul className="border border-line rounded-[var(--radius-sm)] divide-y divide-line">{hits.map((r) => <li key={r.id}><button className="w-full text-left px-3 py-2 hover:bg-sunk" onClick={() => { onPick(r.id); setQ(""); }}>{r.name} <span className="text-muted">· {r.city}</span></button></li>)}</ul>}
    </div>
  );
}

function TwinPlanner({ id, weights }: { id: string; weights: { noise: number; echo: number; crowding: number } }) {
  const [rooms, setRooms] = useState<TwinRoom[] | null>(null);
  const [name, setName] = useState("");
  const [res, setRes] = useState<{ base: { score: number }; each: Record<string, number>; combo: { score: number }; key: string } | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [budget, setBudget] = useState(15000);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    (async () => {
      const t = await loadTwin(id);
      if (!t) return;
      setName(`${t.name}, floor ${t.floor}`);
      const net = await unpackNetwork(t);
      await initTwin({ grid: net.grid, disp: net.disp, width: net.width, w: net.w, h: net.h, f: net.f, scale: net.scale, rooms: net.rooms });
      setRooms(net.rooms);
    })();
  }, [id]);

  useEffect(() => {
    if (!rooms) return;
    setBusy(true);
    const key = [...chosen].sort().join(",");
    modelReadings(id).then((mr) => call<NonNullable<typeof res>>({ type: "fixPlan", weights, ids: [...TWIN_FIX_IDS], chosen, ...mr })).then((r) => {
      setRes({ ...r, key }); // remember which fixes this result is for, so a stale score is never shown
      setBusy(false);
    });
  }, [rooms, weights, chosen]);

  if (!rooms || !res) return <p className="text-muted" role="status">Calculating every fix with the room physics…</p>;
  const cands: Candidate[] = TWIN_FIX_IDS.map((fid) => ({ id: fid, benefit: res.each[fid] ?? 0, cost: costRange(fid, rooms) }));
  const totalCost = chosen.reduce<[number, number]>((a, fid) => { const c = costRange(fid, rooms); return [a[0] + c[0], a[1] + c[1]]; }, [0, 0]);
  const sorted = [...cands].sort((a, b) => (a.cost[1] === 0 ? -1 : 0) - (b.cost[1] === 0 ? -1 : 0) || b.benefit - a.benefit);

  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <h2 className="font-display text-xl">{name}</h2>
        <p className="mt-1">Building score now <strong className="tabular-nums">{toScore(res.base.score).toFixed(1)}/100</strong>{chosen.length > 0 && res.key === [...chosen].sort().join(",") && <> → with your fixes <strong className="tabular-nums">{toScore(res.combo.score).toFixed(1)}/100</strong> (+{(res.base.score - res.combo.score).toFixed(1)} points)</>} <SourceTag kind="simulated" /></p>
        <p className="text-sm text-muted">Average SenseTwin Score (higher = calmer) over rooms and hallway spots, across class time, passing period and lunch, weighted for your profile.</p>
      </Panel>
      <Panel>
        <div className="flex flex-wrap items-end gap-3 mb-3">
          <label className="flex flex-col text-sm">Budget (USD)<input type="number" min={0} step={1000} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="w-36 min-h-11 px-3 rounded-[var(--radius-sm)] border border-line bg-surface" /></label>
          <Button onClick={() => setChosen(optimize(cands, budget).chosen.map((c) => c.id))}>Pick the best plan for this budget</Button>
          {busy && <span className="text-sm text-muted">Recalculating…</span>}
        </div>
        <ul className="flex flex-col divide-y divide-line" data-testid="fix-list">
          {sorted.map((c) => {
            const f = FIXES[c.id];
            const on = chosen.includes(c.id);
            return (
              <li key={c.id} className="py-3 flex gap-3 items-start">
                <input type="checkbox" className="mt-1.5" checked={on} onChange={() => setChosen(on ? chosen.filter((x) => x !== c.id) : [...chosen, c.id])} aria-label={f.name} />
                <div className="flex-1">
                  <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{f.name}</span><span className="tabular-nums text-sm">{c.cost[1] === 0 ? "free" : `${fmtUSD(c.cost[0])}–${fmtUSD(c.cost[1])}`} {c.cost[1] > 0 && <span className="text-xs text-accent">ESTIMATE – verify</span>}</span></div>
                  <p className="text-sm text-muted">{f.effect}</p>
                  <p className="text-sm">{c.id === "quiet_room" ? "Benefit not modeled as a score change." : <>Raises the building score by <strong className="tabular-nums">{c.benefit.toFixed(2)}</strong> points{c.cost[1] > 0 && c.benefit > 0 ? ` (${(c.benefit / (((c.cost[0] + c.cost[1]) / 2) / 1000)).toFixed(3)} points per $1k)` : ""}</>} <SourceTag kind="simulated" /></p>
                </div>
              </li>
            );
          })}
        </ul>
        {chosen.length > 0 && <p className="mt-3 text-sm">Chosen fixes cost about <strong>{fmtUSD(totalCost[0])}–{fmtUSD(totalCost[1])}</strong> (estimates). Also consider: individual accommodations like leaving class 2–3 minutes early (free; see My day).</p>}
      </Panel>
    </div>
  );
}

function SchoolPlanner({ id, weights }: { id: string; weights: { noise: number; echo: number; crowding: number } }) {
  const [d, setD] = useState<SchoolDetail | null | undefined>(undefined);
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => {
    loadSchool(id).then(setD);
  }, [id]);
  if (d === undefined) return <p className="text-muted">Loading…</p>;
  if (!d) return <EmptyState title="This school's state isn't processed yet">Building-level fixes need this school's processed data.</EmptyState>;
  const inp = { indoorDb: d.inputs.indoor_from_outside_db[1], m2PerStudent: d.inputs.m2_per_student[1], enrollment: d.enrollment, level: d.level };
  const scoreWith = (ids: string[]) => personalScore(nationalParts(inp, { stagger: ids.includes("staggered_passing"), glazingDb: ids.includes("facade_glazing") ? 7.5 : 0 }), weights);
  const base = scoreWith([]);
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <h2 className="font-display text-xl">{d.name}</h2>
        <p className="mt-1">Building-level score <strong className="tabular-nums">{toScore(base).toFixed(1)}/100</strong>{chosen.length > 0 && <> → <strong className="tabular-nums">{toScore(scoreWith(chosen)).toFixed(1)}/100</strong></>} <SourceTag kind="simulated" /></p>
        <p className="text-sm text-muted">At building level only staggered passing periods and better windows can be modeled. Room fixes (panels, ceiling tiles, lunch shifts) need the building twin.</p>
      </Panel>
      <Panel>
        <ul className="flex flex-col divide-y divide-line" data-testid="fix-list">
          {BUILDING_FIX_IDS.map((fid) => {
            const f = FIXES[fid];
            const c = costRange(fid);
            const on = chosen.includes(fid);
            const benefit = base - scoreWith([fid]);
            return (
              <li key={fid} className="py-3 flex gap-3 items-start">
                <input type="checkbox" className="mt-1.5" checked={on} onChange={() => setChosen(on ? chosen.filter((x) => x !== fid) : [...chosen, fid])} aria-label={f.name} />
                <div className="flex-1">
                  <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{f.name}</span><span className="tabular-nums text-sm">{c[1] === 0 ? "free" : `${fmtUSD(c[0])}–${fmtUSD(c[1])}`} {c[1] > 0 && <span className="text-xs text-accent">ESTIMATE – verify</span>}</span></div>
                  <p className="text-sm text-muted">{f.effect}</p>
                  <p className="text-sm">Raises the score by <strong className="tabular-nums">{benefit.toFixed(2)}</strong> points <SourceTag kind="simulated" /></p>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}
