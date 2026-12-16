import { useEffect, useMemo, useState } from "react";
import { loadSearch, searchSchools, STATE_NAMES, stateOf, type SearchRow } from "../lib/schools";
import type { SchoolLink } from "../lib/twinstore";

/*
  Pick which public school a building is: a state menu + name search over the same school list the map uses.
  Shows the current link with a "change" button. Used on My building.
*/
export default function SchoolPicker({ value, onChange }: { value?: SchoolLink; onChange: (s: SchoolLink | undefined) => void }) {
  const [editing, setEditing] = useState(!value);
  const [state, setState] = useState(value ? stateOf(value.id) ?? "VA" : "VA");
  const [rows, setRows] = useState<SearchRow[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (editing) loadSearch(state).then(setRows).catch(() => setRows([]));
  }, [state, editing]);
  useEffect(() => setEditing(!value), [value]);
  const hits = useMemo(() => searchSchools(rows, q, 6), [rows, q]);

  if (!editing && value) {
    return (
      <div className="flex items-center gap-2 text-sm" data-testid="school-link">
        <span>School: <strong>{value.name}</strong></span>
        <button type="button" className="underline" onClick={() => setEditing(true)}>change</button>
        <button type="button" className="underline text-muted" onClick={() => onChange(undefined)}>unlink</button>
      </div>
    );
  }
  return (
    <div className="relative flex flex-col gap-1 text-sm">
      <span>Which school is this? <span className="text-muted">(optional)</span></span>
      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="School name or city" aria-label="Find the school for this building" className="flex-1 min-w-48 min-h-10 px-3 border border-line bg-surface" />
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label="State" className="min-h-10 px-2 border border-line bg-surface">
          {Object.keys(STATE_NAMES).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      {q && (
        <ul role="listbox" aria-label="Matching schools" className="absolute top-full z-20 mt-1 w-full bg-surface border border-line shadow-lg max-h-64 overflow-auto">
          {hits.length === 0 && <li className="px-3 py-2 text-muted">No {state} schools match.</li>}
          {hits.map((r) => (
            <li key={r.id} role="option" aria-selected="false">
              <button type="button" className="w-full text-left px-3 py-2 hover:bg-sunk" onClick={() => { onChange({ id: r.id, name: r.name }); setQ(""); }}>
                <span className="font-semibold">{r.name}</span> <span className="text-muted">· {r.city}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
