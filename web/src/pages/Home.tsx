import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type { MapSelection } from "../components/SchoolMap";
import AddYourSchoolData from "../components/AddYourSchoolData";

// The map library is big (~1 MB), so the search and text show first and the map loads right after.
const SchoolMap = lazy(() => import("../components/SchoolMap"));
import { LoadLegend, Panel, SourceTag } from "../components/ui";
import { toScore } from "../lib/score";
import { LEVELS, loadSearch, loadStates, searchSchools, STATE_NAMES, type SearchRow, type StatesSummary } from "../lib/schools";

// Home = the national map. Search a school, or click a dot, to see its estimate and open its profile.
export default function Home() {
  const [state, setState] = useState("VA");
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<(MapSelection & { row?: SearchRow }) | null>(null);
  const [flyTo, setFlyTo] = useState<{ lon: number; lat: number; id: string } | null>(null);
  const [summary, setSummary] = useState<StatesSummary | null>(null);

  useEffect(() => {
    loadStates().then(setSummary);
  }, []);
  useEffect(() => {
    loadSearch(state).then(setRows);
  }, [state]);
  const hits = useMemo(() => searchSchools(rows, query), [rows, query]);
  const st = summary?.states[state];

  function pick(r: SearchRow) {
    setSelected({ id: r.id, name: r.name, score: r.score[1], lo: r.score[0], hi: r.score[2], pending: r.pending, row: r });
    setFlyTo({ lon: r.lon, lat: r.lat, id: r.id });
    setQuery("");
  }

  return (
    <div className="flex flex-col md:grid md:grid-cols-[24rem_1fr] md:h-[calc(100dvh-6.25rem)]">
      {/* On phones the map comes first; on desktop it fills the right side. */}
      <Suspense fallback={<div className="order-1 md:order-2 h-[55dvh] md:h-full w-full bg-sunk" aria-hidden="true" />}>
        <SchoolMap
          className="order-1 md:order-2 h-[55dvh] md:h-full w-full"
          onSelect={(s) => setSelected({ ...s, row: rows.find((r) => r.id === s.id) })}
          flyTo={flyTo}
        />
      </Suspense>
      <aside className="order-2 md:order-1 overflow-y-auto border-r border-line px-4 md:px-6 py-6 flex flex-col gap-6">
        <div>
          <h1 className="font-display text-[1.75rem] md:text-[2rem] leading-tight">How loud, echoey and crowded is a school?</h1>
          <p className="mt-3 text-muted">
            Every U.S. public school gets a building-level SenseTwin Score (100 = calmest) from public records and published research, with an
            honest range. For room-by-room detail and calm routes, add <Link to="/twin">your own building</Link>.
          </p>
        </div>

        <div className="relative">
          <div className="flex gap-2 items-end">
            <label className="flex-1 flex flex-col gap-1.5">
              <span className="font-semibold">Find a school</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, city or district"
                className="min-h-12 px-4 rounded-[var(--radius)] border border-line bg-surface placeholder:text-muted"
                aria-controls={query ? "school-results" : undefined}
                aria-expanded={Boolean(query)}
                aria-autocomplete="list"
                role="combobox"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="sr-only">State</span>
              <select value={state} onChange={(e) => setState(e.target.value)} className="min-h-12 rounded-[var(--radius)] border border-line bg-surface px-2" aria-label="State">
                {Object.keys(STATE_NAMES).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          {query && (
            <ul id="school-results" role="listbox" aria-label="Matching schools" className="absolute z-20 mt-1 w-full bg-surface border border-line rounded-[var(--radius)] shadow-lg max-h-80 overflow-auto">
              {hits.length === 0 && <li className="px-4 py-3 text-muted">No {state} schools match “{query}”.</li>}
              {hits.map((r) => (
                <li key={r.id} role="option" aria-selected="false">
                  <button className="w-full text-left px-4 py-2.5 hover:bg-sunk focus:bg-sunk" onClick={() => pick(r)}>
                    <span className="block font-semibold">{r.name}</span>
                    <span className="block text-sm text-muted">{r.city} · {LEVELS[r.level]} · {r.enrollment.toLocaleString()} students</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {selected ? (
          <Panel className="flex flex-col gap-3">
            <div>
              <h2 className="font-display text-xl leading-snug">{selected.name}</h2>
              {selected.row && <p className="text-sm text-muted">{selected.row.city} · {selected.row.district}</p>}
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-[2.25rem] font-bold leading-none tabular-nums">{Math.round(toScore(selected.score))}</span>
              <span className="text-muted">/100 SenseTwin Score</span>
            </div>
            <p className="text-sm text-muted">
              Likely {Math.round(toScore(selected.hi))}–{Math.round(toScore(selected.lo))}. Higher is calmer. {selected.pending ? "Processing pending for this state, so the range is wide." : "Estimated from public data, not measured."}
            </p>
            <div className="flex gap-2 flex-wrap"><SourceTag kind="simulated" /><SourceTag kind="public" /></div>
            <Link to={`/school/${selected.id}`} className="inline-flex items-center justify-center min-h-11 px-4 rounded-[var(--radius)] bg-accent text-white font-semibold no-underline hover:bg-accent-hover">
              Open school profile
            </Link>
          </Panel>
        ) : (
          <p className="text-muted">Search for a school or click a dot on the map.</p>
        )}

        <Panel>
          <h2 className="font-semibold mb-3">Reading the map</h2>
          <LoadLegend />
          <ul className="mt-3 text-sm text-muted flex flex-col gap-1">
            <li>Filled dot: estimated from public data. Darker = lower score (more noise, echo or crowding expected).</li>
            <li>Hollow ring: processing pending, wide range.</li>
          </ul>
        </Panel>

        {st && (
          <Panel>
            <h2 className="font-semibold mb-2">{STATE_NAMES[state]}</h2>
            <p className="text-sm">
              {st.schools.toLocaleString()} public schools. {st.processed ? <>Typical SenseTwin Score {Math.round(toScore(st.median))} (most between {Math.round(toScore(st.p90))} and {Math.round(toScore(st.p10))}). {st.fixes_help_most} schools are consistently in the state's top fifth: where fixes could help most.</> : "Processing pending."}
            </p>
          </Panel>
        )}
        <AddYourSchoolData />
      </aside>
    </div>
  );
}
