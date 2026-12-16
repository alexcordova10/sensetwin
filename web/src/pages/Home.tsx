import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { FlyTarget, MapSelection, Nearby } from "../components/SchoolMap";
import AddYourSchoolData from "../components/AddYourSchoolData";

// The map library is big (~1 MB), so the search and text show first and the map loads right after.
const SchoolMap = lazy(() => import("../components/SchoolMap"));
import { LoadLegend, Panel, SourceTag } from "../components/ui";
import { toScore } from "../lib/score";
import { LEVELS, loadSearch, loadStates, searchSchools, stateOf, STATE_NAMES, type SearchRow, type StatesSummary } from "../lib/schools";
import { loadHomeSchool, saveHomeSchool, type HomeSchool } from "../lib/userdata";
import { listTwins, twinsForSchool, type Entry } from "../lib/twinstore";

// Home = the national map. Search a school, or click a dot, to see its estimate and open its profile.
export default function Home() {
  const [state, setState] = useState("VA");
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<(MapSelection & { row?: SearchRow }) | null>(null);
  const [flyTo, setFlyTo] = useState<FlyTarget | null>(null);
  const [summary, setSummary] = useState<StatesSummary | null>(null);
  const [home, setHome] = useState<HomeSchool | null>(null);
  const [locate, setLocate] = useState<{ lon: number; lat: number; t: number } | null>(null);
  const [nearby, setNearby] = useState<Nearby[] | null>(null);
  const [locMsg, setLocMsg] = useState("");
  const [buildings, setBuildings] = useState<Entry[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    loadStates().then(setSummary);
    // Your default school: open the map on it (its state's list, highlighted with its popup).
    loadHomeSchool().then(async (h) => {
      if (!h) return;
      setHome(h);
      // Your school has your building: open straight on it (once per visit, so "Schools" still shows this map).
      // Plans saved before linking existed count as your school's too.
      if (!sessionStorage.getItem("st-opened-building")) {
        const linked = await twinsForSchool(h.id).catch(() => []);
        const mine = linked.length ? linked : (await listTwins().catch(() => [])).filter((t) => !t.school);
        if (mine.length) {
          sessionStorage.setItem("st-opened-building", "1");
          const first = [...mine].sort((x, y) => parseFloat(x.floor) - parseFloat(y.floor))[0];
          navigate("/twin", { replace: true, state: { open: first.id } });
          return;
        }
      }
      const st = stateOf(h.id);
      if (!st) return;
      setState(st);
      const r = (await loadSearch(st)).find((x) => x.id === h.id);
      if (r) pick(r);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Your saved buildings linked to the selected school.
  useEffect(() => {
    if (selected) twinsForSchool(selected.id).then(setBuildings).catch(() => setBuildings([]));
    else setBuildings([]);
  }, [selected]);

  // "Use my location": the browser asks permission; the position is only used here to center the map.
  function findSchoolsNearMe() {
    if (!("geolocation" in navigator)) return setLocMsg("This browser can't share its location.");
    setLocMsg("Finding schools near you…");
    navigator.geolocation.getCurrentPosition(
      (p) => setLocate({ lon: p.coords.longitude, lat: p.coords.latitude, t: Date.now() }),
      () => setLocMsg("Location not available. You can still search by name."),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }
  function gotNearby(list: Nearby[]) {
    setNearby(list);
    setLocMsg(list.length ? "" : "No schools found near you.");
    const st = list[0] && stateOf(list[0].id);
    if (st) setState(st);
  }
  // A school clicked on the map may be in another state than the search menu: load that state's list for its details.
  function selectFromMap(s: MapSelection) {
    const row = rows.find((r) => r.id === s.id);
    setSelected({ ...s, row });
    const st = stateOf(s.id);
    if (!row && st)
      loadSearch(st).then((rs) => setSelected((cur) => (cur?.id === s.id ? { ...cur, row: rs.find((r) => r.id === s.id) } : cur))).catch(() => undefined);
  }
  async function pickNearby(n: Nearby) {
    const st = stateOf(n.id);
    const r = st ? (await loadSearch(st)).find((x) => x.id === n.id) : undefined;
    if (r) pick(r);
  }
  function toggleHome() {
    if (!selected?.row) return;
    const next = home?.id === selected.id ? null : { id: selected.id, name: selected.name, lon: selected.row.lon, lat: selected.row.lat };
    setHome(next);
    saveHomeSchool(next).catch(() => undefined);
  }
  useEffect(() => {
    loadSearch(state).then(setRows);
  }, [state]);
  const hits = useMemo(() => searchSchools(rows, query), [rows, query]);
  const st = summary?.states[state];

  function pick(r: SearchRow) {
    setSelected({ id: r.id, name: r.name, score: r.score[1], lo: r.score[0], hi: r.score[2], pending: r.pending, row: r });
    setFlyTo({ lon: r.lon, lat: r.lat, id: r.id, name: r.name, score: r.score[1], lo: r.score[0], hi: r.score[2] });
    setQuery("");
  }

  return (
    <div className="flex flex-col md:grid md:grid-cols-[24rem_1fr] md:h-[calc(100dvh-6.25rem-2px)]">
      {/* On phones the map comes first; on desktop it fills the right side. */}
      <Suspense fallback={<div className="order-1 md:order-2 h-[55dvh] md:h-full w-full bg-sunk" aria-hidden="true" />}>
        <SchoolMap
          className="order-1 md:order-2 h-[55dvh] md:h-full w-full"
          onSelect={selectFromMap}
          flyTo={flyTo}
          locate={locate}
          onNearby={gotNearby}
          onOpen={(id) => navigate(`/school/${id}`)}
        />
      </Suspense>
      <aside className="order-2 md:order-1 overflow-y-auto border-r border-line px-4 md:px-6 py-6 flex flex-col gap-6">
        <div>
          <h1 className="font-display text-[1.75rem] md:text-[2rem] leading-tight">How loud, echoey and crowded is a school?</h1>
          <p className="mt-3 text-muted">
            A 0–100 score for every U.S. public school (0 = calmest, 100 = most overwhelming), from public data.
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
                className="min-h-12 px-4 border border-line bg-surface placeholder:text-muted"
                aria-controls={query ? "school-results" : undefined}
                aria-expanded={Boolean(query)}
                aria-autocomplete="list"
                role="combobox"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="sr-only">State</span>
              <select value={state} onChange={(e) => setState(e.target.value)} className="min-h-12 border border-line bg-surface px-2" aria-label="State">
                {Object.keys(STATE_NAMES).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          {query && (
            <ul id="school-results" role="listbox" aria-label="Matching schools" className="absolute z-20 mt-1 w-full bg-surface border border-line shadow-lg max-h-80 overflow-auto">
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

        <div className="-mt-3 flex flex-col gap-2">
          <button type="button" onClick={findSchoolsNearMe} className="self-start text-sm font-semibold underline">Use my location</button>
          {locMsg && <p className="text-sm text-muted" role="status">{locMsg}</p>}
          {nearby && nearby.length > 0 && (
            <div>
              <h2 className="text-sm font-semibold mb-1">Near you</h2>
              <ul className="flex flex-col border border-line divide-y divide-line bg-surface" data-testid="nearby">
                {nearby.map((n) => (
                  <li key={n.id}>
                    <button type="button" className="w-full text-left px-3 py-2 hover:bg-sunk flex justify-between gap-3" onClick={() => pickNearby(n)}>
                      <span>{n.name}</span>
                      <span className="text-sm text-muted tabular-nums whitespace-nowrap">{Math.round(toScore(n.score))}/100 · {n.km < 1 ? "<1" : n.km.toFixed(n.km < 10 ? 1 : 0)} km</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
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
              Range {Math.round(toScore(selected.lo))}–{Math.round(toScore(selected.hi))}. Lower is calmer.
            </p>
            <div className="flex gap-2 flex-wrap"><SourceTag kind="simulated" /><SourceTag kind="public" /></div>
            <Link to={`/school/${selected.id}`} className="inline-flex items-center justify-center min-h-11 px-4 bg-accent text-on-accent font-semibold no-underline hover:bg-accent-hover">
              Open school profile
            </Link>
            {selected.row && (
              <button type="button" onClick={toggleHome} aria-pressed={home?.id === selected.id} className="min-h-10 px-4 border border-line font-semibold">
                {home?.id === selected.id ? "★ My school (opens first)" : "☆ Make this my school"}
              </button>
            )}
            {buildings.length > 0 && (
              <div className="text-sm">
                <span className="font-semibold">Your building:</span>{" "}
                {buildings.map((b, i) => (
                  <span key={b.id}>
                    {i > 0 && ", "}
                    <Link to="/twin" state={{ open: b.id }}>floor {b.floor}</Link>
                  </span>
                ))}
              </div>
            )}
          </Panel>
        ) : (
          <p className="text-muted">Search for a school or click a dot on the map.</p>
        )}

        <Panel>
          <h2 className="font-semibold mb-3">Reading the map</h2>
          <LoadLegend />
          <ul className="mt-3 text-sm text-muted flex flex-col gap-1">
            <li>Each dot is a school. Yellower = more noise, crowding or echo expected.</li>
          </ul>
          <div className="mt-3 text-sm flex flex-col gap-1" data-testid="home-score-math">
            <p className="font-semibold">How the score is calculated</p>
            <p className="font-mono text-[0.8rem]">0.35 × outside noise + 0.45 × crowding + 0.20 × school size</p>
            <p className="text-muted">Each part is 0–100 (100 = worst): traffic and aircraft noise through the walls, floor area per student, and enrollment. Uncertain inputs are drawn 500 times; the score is the middle result.</p>
          </div>
        </Panel>

        {st && (
          <Panel>
            <h2 className="font-semibold mb-2">{STATE_NAMES[state]}</h2>
            <p className="text-sm">
              {st.schools.toLocaleString()} schools. {st.processed ? <>Typical score {Math.round(toScore(st.median))} (most {Math.round(toScore(st.p10))}–{Math.round(toScore(st.p90))}). {st.fixes_help_most} are where fixes could help most.</> : "Processing pending."}
            </p>
          </Panel>
        )}
        <AddYourSchoolData />
      </aside>
    </div>
  );
}
