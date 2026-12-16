import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Page from "./Page";
import { Panel, SourceTag } from "../components/ui";
import { SOURCES, type SourceKind } from "../lib/sources";

/*
  How it works, kept short: the score formula, the building twin, source labels, what we checked
  (from pipeline/05_validate.py), limits, every cited number, and data licenses.
*/

type Evidence = { id: string; quantity: string; value: string; unit: string; range_low: string; range_high: string; space_type: string; metric: string; source_title: string; source_url: string; notes: string; confidence: string; verified: string };
type Validation = {
  generated: string;
  A_tiles_vs_raw: { schools: number; same_pct: number };
  B_noisecapture: { cells: number; spearman_all: number; phone_median_where_bts_below45: number; phone_median_where_bts_60plus: number };
  C_acoustics: { rooms: { room: string; ours_rt60: number; pra_sabine: number; pra_eyring: number; ours_sabine: number; "sim_scatter_0.2": number; "sim_scatter_0.5": number }[]; pyroomacoustics: string };
  D_published_ranges: { room: string; published: [number, number]; source: string; model_p10_p50_p90: [number, number, number]; pct_inside: number }[];
  E_sensitivity: { school: string; base: number; bars: { input: string; low_end: number; high_end: number; swing: number }[] }[];
  F_stability: { spearman_between_draws_median: number; stable_in_top20: number; uncertain: number; schools: number };
};

export default function About() {
  const [v, setV] = useState<Validation | null>(null);
  const [ev, setEv] = useState<Evidence[]>([]);
  useEffect(() => {
    fetch("/data/validation.json").then((r) => r.json()).then(setV).catch(() => undefined);
    fetch("/data/evidence.json").then((r) => r.json()).then(setEv).catch(() => undefined);
  }, []);

  return (
    <Page title="How it works" lead="How the scores are made, what we checked, and what they can't tell you.">
      <div className="flex flex-col gap-6">
        <Panel>
          <h2 className="font-display text-xl mb-2">School score (every U.S. public school)</h2>
          <p className="font-mono text-sm mb-3">Score = 100 − (0.35 × outside noise + 0.45 × crowding + 0.20 × school size)</p>
          <ol className="list-decimal pl-5 flex flex-col gap-1">
            <li><strong>Outside noise</strong>: the BTS transportation noise level at the school, minus 20–35 dB for the walls and windows, compared with the 35 dBA classroom limit (S-curve).</li>
            <li><strong>Crowding</strong>: building floor area (Overture footprint × floors) per student, compared with a typical new school.</li>
            <li><strong>School size</strong>: enrollment (NCES).</li>
          </ol>
          <p className="mt-3 text-sm">Each part is 0–100 (100 = worst). Uncertain inputs are drawn 500 times with a fixed seed; the score is the middle result and the range covers 80% of draws. Your profile can change the three weights.</p>
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-2">Your building (room by room)</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li>Computer vision (OpenCV) finds rooms and hallways on your evacuation map and infers the doors; AI can read the room labels.</li>
            <li>Each space gets noise, echo (Sabine/Eyring) and crowding for class time, passing periods and lunch, from published levels and a foot-traffic simulation.</li>
            <li>Routes use only hallways, lobbies and doors, and are at most 35% (and 15 m) longer than the shortest. Route score = the score along the walk averaged over walking time (people walk slower in crowds; Weidmann 1993).</li>
            <li>Between floors: stairs marked with the same name on each floor connect them, and the calmest shared staircase is used. The climb counts too: about 0.57 m/s going up, slower when crowded (Pouw et al. 2023), over ~8 m of stairs per floor (IBC step sizes, assumed 4 m floor height). Elevators only with “I have elevator access”.</li>
          </ul>
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-2">Source labels</h2>
          <ul className="grid sm:grid-cols-2 gap-2">
            {(Object.keys(SOURCES) as SourceKind[]).map((k) => (
              <li key={k} className="flex gap-2 items-start text-sm"><SourceTag kind={k} /><span>{SOURCES[k].explain}</span></li>
            ))}
          </ul>
        </Panel>

        {v && <ValidationSection v={v} />}

        <Panel>
          <h2 className="font-display text-xl mb-2">Limits</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li>Room values come from published levels and room acoustics, not sensors in your school; your phone readings replace them where you take them.</li>
            <li>Outside noise is transportation only (roads, rail, aircraft). Below the map's lowest level (45 dB) we use 35–45 dB.</li>
            <li>13,391 school buildings have no floor count or height in the open data, so their crowding is less certain.</li>
            <li>The floor plan reader can mislabel rooms or miss doors: check the map and fix it in the editor.</li>
            <li>A planning aid, not a ranking of school quality or a diagnosis.</li>
          </ul>
        </Panel>

        <EvidenceTable rows={ev} />

        <Panel>
          <h2 className="font-display text-xl mb-2">Data and licenses</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1 text-sm">
            <li>School records: NCES EDGE Public School Locations and Common Core of Data, 2024–25 (U.S. Department of Education, public domain).</li>
            <li>Noise: U.S. DOT Bureau of Transportation Statistics, National Transportation Noise Map 2022 (public domain).</li>
            <li>Buildings: Overture Maps Foundation buildings (release 2026-11-18.0), including OpenStreetMap data, © OpenStreetMap contributors, ODbL 1.0.</li>
            <li>Validation: NoiseCapture / Noise-Planet (Université Gustave Eiffel), ODbL 1.0. Room acoustics cross-check: pyroomacoustics (MIT).</li>
            <li>Base map: OpenFreeMap (“liberty” style), © OpenMapTiles, © OpenStreetMap contributors.</li>
            <li>Terrain: Natural Earth II shaded relief (public domain); elevation from Tilezen/Mapzen terrain tiles on AWS Open Data (SRTM, USGS 3DEP, GMTED, ETOPO1 and others).</li>
            <li>Floor plan computer vision: OpenCV.js 5.1.0 (official build from opencv.org), Apache License 2.0.</li>
            <li>AI features use Claude by Anthropic. AI-written text is marked “AI-generated”.</li>
          </ul>
        </Panel>
      </div>
    </Page>
  );
}

function ValidationSection({ v }: { v: Validation }) {
  const gym = v.C_acoustics.rooms.find((r) => r.room === "gym");
  const cls = v.C_acoustics.rooms.find((r) => r.room.startsWith("classroom"));
  const [which, setWhich] = useState(0);
  const tor = v.E_sensitivity[which];
  return (
    <Panel>
      <h2 className="font-display text-xl mb-2">What we checked</h2>
      <p className="text-sm text-muted mb-3">Virginia data, {v.generated} (reports/validation.md).</p>
      <ul className="list-disc pl-5 flex flex-col gap-2">
        <li><strong>Noise map reading:</strong> map tiles and the raw BTS file give the same band at {v.A_tiles_vs_raw.same_pct}% of {v.A_tiles_vs_raw.schools.toLocaleString()} schools.</li>
        <li><strong>Phone recordings vs. noise map:</strong> weak agreement (rank correlation {v.B_noisecapture.spearman_all}, {v.B_noisecapture.cells.toLocaleString()} cells); phones capture minutes of all sound, the map a modeled day of traffic only.</li>
        {cls && <li><strong>Echo math:</strong> classroom {cls.ours_sabine} s in our code vs {cls.pra_sabine} s in pyroomacoustics (Sabine).</li>}
        <li><strong>Echo in corridors and large rooms</strong> is underestimated by simple formulas, so their ranges are widened upward.{gym && ` Gym: ${gym.ours_rt60} s vs ${gym["sim_scatter_0.5"]} s simulated.`}</li>
        <li><strong>Stability:</strong> two random draws rank schools with correlation {v.F_stability.spearman_between_draws_median}. {v.F_stability.stable_in_top20} schools stay in their state's top fifth in 80%+ of draws (“where fixes could help most”); {v.F_stability.uncertain} are too uncertain to call.</li>
              </ul>

      <h3 className="font-semibold mt-5 mb-2">Echo times vs. published measurements</h3>
      <div className="overflow-x-auto">
        <table className="text-sm w-full">
          <thead><tr className="text-left border-b border-line"><th className="py-1 pr-3">Room</th><th className="pr-3">Our model (10th–90th)</th><th className="pr-3">Measured range</th><th className="pr-3">Draws inside</th><th>Source</th></tr></thead>
          <tbody>
            {v.D_published_ranges.map((d, i) => (
              <tr key={i} className="border-b border-line align-top"><td className="py-1 pr-3">{d.room}</td><td className="pr-3 tabular-nums">{d.model_p10_p50_p90[0]}–{d.model_p10_p50_p90[2]} s</td><td className="pr-3 tabular-nums">{d.published[0]}–{d.published[1]} s</td><td className="pr-3 tabular-nums">{d.pct_inside}%</td><td className="text-muted">{d.source}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="font-semibold mt-5 mb-1">Which inputs matter most</h3>
      <p className="text-sm text-muted mb-2">Change in load points when one input moves across its range (the score moves the opposite way).</p>
      {v.E_sensitivity.length > 1 && (
        <div role="tablist" aria-label="Example school" className="flex gap-2 mb-2">
          {v.E_sensitivity.map((s, i) => <button key={s.school} role="tab" aria-selected={which === i} onClick={() => setWhich(i)} className={`px-3 min-h-10 border text-sm ${which === i ? "bg-accent text-on-accent border-accent" : "border-line"}`}>{s.school}</button>)}
        </div>
      )}
      <p className="text-sm mb-1">{tor.school}: score {tor.base} <SourceTag kind="simulated" /></p>
      <div className="h-64" role="img" aria-label={`Tornado chart for ${tor.school}: ${tor.bars.map((b) => `${b.input} moves the score by ${b.swing} points`).join("; ")}`}>
        <ResponsiveContainer>
          <BarChart data={tor.bars} layout="vertical" stackOffset="sign" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <XAxis type="number" tickFormatter={(x) => `${x > 0 ? "+" : ""}${x}`} />
            <YAxis type="category" dataKey="input" width={190} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(x) => `${Number(x) > 0 ? "+" : ""}${x} points`} />
            <ReferenceLine x={0} stroke="currentColor" />
            <Bar dataKey="low_end" name="input at its low end" stackId="s" fill="var(--color-load-2)" />
            <Bar dataKey="high_end" name="input at its high end" stackId="s" fill="var(--color-load-6)" />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

function EvidenceTable({ rows }: { rows: Evidence[] }) {
  const [q, setQ] = useState("");
  const [space, setSpace] = useState("all");
  const spaces = useMemo(() => ["all", ...Array.from(new Set(rows.map((r) => r.space_type))).sort()], [rows]);
  const shown = useMemo(() => {
    const w = q.toLowerCase();
    return rows.filter((r) => (space === "all" || r.space_type === space) && (!w || `${r.quantity} ${r.source_title} ${r.notes}`.toLowerCase().includes(w)));
  }, [rows, q, space]);
  return (
    <Panel>
      <h2 className="font-display text-xl mb-1">Every cited number</h2>
      <p className="text-sm text-muted mb-3">{rows.length} values the model uses, with their sources.</p>
      <div className="flex flex-wrap gap-2 mb-3">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search (e.g. cafeteria, ceiling, ANSI)" aria-label="Search the evidence table" className="flex-1 min-w-48 min-h-11 px-3 border border-line bg-surface" />
        <select value={space} onChange={(e) => setSpace(e.target.value)} aria-label="Type of space" className="min-h-11 px-2 border border-line bg-surface">
          {spaces.map((s) => <option key={s} value={s}>{s === "all" ? "All spaces" : s.replaceAll("_", " ")}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto max-h-[32rem] overflow-y-auto border border-line ">
        <table className="text-sm w-full" data-testid="evidence-table">
          <thead className="sticky top-0 bg-surface"><tr className="text-left border-b border-line"><th className="p-2">What</th><th className="p-2">Value</th><th className="p-2">Source</th></tr></thead>
          <tbody>
            {shown.slice(0, 200).map((r) => (
              <tr key={r.id} className="border-b border-line align-top">
                <td className="p-2">{r.quantity}<span className="block text-xs text-muted">{r.space_type.replaceAll("_", " ")}{r.metric ? ` · ${r.metric}` : ""}</span></td>
                <td className="p-2 tabular-nums whitespace-nowrap">{r.value || (r.range_low && `${r.range_low}–${r.range_high}`)} {r.unit}{r.value && r.range_low ? <span className="block text-xs text-muted">{r.range_low}–{r.range_high}</span> : null}</td>
                <td className="p-2">{r.source_url ? <a href={r.source_url} target="_blank" rel="noreferrer noopener" className="text-accent underline">{r.source_title}</a> : r.source_title}{r.notes && <span className="block text-xs text-muted">{r.notes}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted mt-2">Showing {Math.min(shown.length, 200)} of {shown.length} (full table: data/evidence/evidence.csv).</p>
    </Panel>
  );
}
