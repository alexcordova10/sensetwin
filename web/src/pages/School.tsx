import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import Page from "./Page";
import { AiTag, Button, EmptyState, Estimate, Panel, ScoreBar, SourceTag } from "../components/ui";
import AddYourSchoolData from "../components/AddYourSchoolData";
import { LEVELS, loadSchool, loadSearch, stateOf, type SchoolDetail, type SearchRow, STATE_NAMES } from "../lib/schools";
import { callClaude } from "../lib/api";
import type { SourceKind } from "../lib/sources";
import { isDefault, personalScore } from "../lib/personal";
import { toScore } from "../lib/score";
import { useProfile } from "../store/profile";

/*
  School profile: the building-level Sensory Load with its range, what drives it, the public inputs with
  their sources, honest flags, and ideas for where fixes could help (free ones first).
*/

const DRIVER_LABEL = { outside_noise: "Outside traffic & aircraft noise", crowding: "Crowding (space per student)", school_size: "School size (passing-period crowds)" } as const;
const SRC: Record<string, SourceKind> = { "public data": "public", assumption: "assumption" };

export default function School() {
  const { id = "" } = useParams();
  const weights = useProfile((s) => s.profile.weights);
  const [detail, setDetail] = useState<SchoolDetail | null | undefined>(undefined);
  const [row, setRow] = useState<SearchRow | null | undefined>(undefined); // undefined = still loading

  useEffect(() => {
    setDetail(undefined);
    setRow(undefined);
    loadSchool(id).then(setDetail).catch(() => setDetail(null));
    const st = stateOf(id);
    if (st) loadSearch(st).then((rows) => setRow(rows.find((r) => r.id === id) ?? null)).catch(() => setRow(null));
    else setRow(null);
  }, [id]);

  // Still loading the school's detail file: show its name (if known) and wait. "Pending" is only shown once we
  // KNOW there's no detail for this school, never just because the detail file is slower to arrive.
  if (detail === undefined) return <Page title={row?.name ?? "Loading…"} lead={row ? "Loading this school's estimate…" : undefined} />;

  // State not processed yet: show what we know from the federal records, with the wide range.
  if (detail === null) {
    if (row === undefined) return <Page title="Loading…" />;
    if (!row) {
      return (
        <Page title="School not found">
          <EmptyState title="We couldn't find that school" action={<Link to="/">Back to the map</Link>}>It may have closed, or the link is mistyped.</EmptyState>
        </Page>
      );
    }
    return (
      <Page title={row.name} lead={`${row.city} · ${row.district} · ${LEVELS[row.level]} · ${row.enrollment.toLocaleString()} students`}>
        <Panel className="flex flex-col gap-4">
          <ScoreBar label="SenseTwin Score (processing pending)" value={toScore(row.score[1])} low={toScore(row.score[2])} high={toScore(row.score[0])} source="assumption" />
          <p className="text-muted">This state hasn't been processed yet, so we only know enrollment and location. The range is wide on purpose.</p>
        </Panel>
        <div className="mt-6"><AddYourSchoolData schoolName={row.name} /></div>
      </Page>
    );
  }

  const d = detail;
  const [lo, med, hi] = d.score;
  const mainDriver = (Object.entries(d.drivers) as [keyof typeof DRIVER_LABEL, number][]).sort((a, b) => b[1] - a[1])[0][0];
  const driverMax = Math.max(...Object.values(d.drivers), 1);

  return (
    <Page title={d.name} lead={`${d.city}, ${d.state} · ${d.district} · ${d.level}, grades ${d.grades[0]}–${d.grades[1]}`} wide>
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex flex-col gap-6">
          <Panel className="flex flex-col gap-4">
            <ScoreBar label="SenseTwin Score (building level)" value={toScore(med)} low={toScore(hi)} high={toScore(lo)} source="simulated" />
            <ScoreMath components={d.components} score={toScore(med)} />
            {!isDefault(weights) && (() => {
              const at = (q: 0 | 1 | 2) => personalScore({ outside_noise: d.components.outside_noise[q], crowding: d.components.crowding[q], school_size: d.components.school_size[q] }, weights);
              return <ScoreBar label="For your profile" value={toScore(at(1))} low={toScore(Math.max(at(0), at(2)))} high={toScore(Math.min(at(0), at(2)))} source="simulated" />;
            })()}
            <p className="text-sm text-muted">
              Higher is calmer: 100 would mean no noise, echo or crowding problems expected for the building overall. Estimated from public data with a physics model and
              500 random draws over everything uncertain. It is not a measurement, and it doesn't know about individual rooms.
            </p>
            {d.fixes_help_most && (
              <p className="bg-accent-soft text-accent px-3 py-2 text-sm">
                In {STATE_NAMES[d.state] ?? d.state}'s top fifth in {Math.round(d.top_share * 100)}% of draws: one of the schools where fixes could help most.
              </p>
            )}
          </Panel>

          <Panel>
            <h2 className="font-display text-xl mb-1">What drives it</h2>
            <p className="text-sm text-muted mb-4">Points each factor takes off a perfect 100 (median, default profile).</p>
            <ul className="flex flex-col gap-4">
              {(Object.keys(DRIVER_LABEL) as (keyof typeof DRIVER_LABEL)[]).map((k) => (
                <li key={k}>
                  <div className="flex justify-between gap-3 flex-wrap mb-1">
                    <span>{DRIVER_LABEL[k]}</span>
                    <span className="flex items-center gap-2"><span className="tabular-nums font-semibold">{d.drivers[k].toFixed(0)}</span><SourceTag kind={SRC[d.sources[k]] ?? "assumption"} /></span>
                  </div>
                  <div className="h-2.5 bg-sunk" aria-hidden="true">
                    <div className="h-2.5 bg-load-4" style={{ width: `${(d.drivers[k] / driverMax) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel className="flex flex-col gap-5">
            <h2 className="font-display text-xl">The inputs</h2>
            <Estimate label="Outside transportation noise (24-hour average, loudest within 100 m)" value={d.inputs.outside_noise_db[1]} low={d.inputs.outside_noise_db[0]} high={d.inputs.outside_noise_db[2]} unit="dB" min={30} max={90} source={SRC[d.sources.outside_noise]} />
            <p className="text-sm text-muted -mt-3">
              BTS National Transportation Noise Map 2022, read from the published map tiles as a 5–10 dB band. BTS models an average day to track trends; it is not a measurement at this site.
            </p>
            <Estimate label="Reaching classrooms through walls and windows" value={d.inputs.indoor_from_outside_db[1]} low={d.inputs.indoor_from_outside_db[0]} high={d.inputs.indoor_from_outside_db[2]} unit="dB" min={0} max={60} source="simulated" target={{ value: 35, label: "classroom target 35 dBA" }} />
            <Estimate label="Building floor area per student" value={d.inputs.m2_per_student[1]} low={d.inputs.m2_per_student[0]} high={d.inputs.m2_per_student[2]} unit="m²" min={0} max={30} digits={1} source={SRC[d.sources.crowding]} />
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span>Enrollment <strong className="tabular-nums">{d.enrollment.toLocaleString()}</strong> <SourceTag kind="public" /></span>
              {d.student_teacher_ratio && <span>Students per teacher <strong className="tabular-nums">{d.student_teacher_ratio}</strong> <SourceTag kind="public" /></span>}
              {d.building?.found && (
                <span>
                  Main building footprint <strong className="tabular-nums">{d.building.main_m2?.toLocaleString()} m²</strong>
                  {d.building.floors ? <>, {d.building.floors} floors</> : null} <SourceTag kind="public" />
                </span>
              )}
            </div>
            {d.flags.length > 0 && (
              <div>
                <h3 className="font-semibold text-sm mb-1">Why the range is as wide as it is</h3>
                <ul className="text-sm text-muted list-disc pl-5">{d.flags.map((f) => <li key={f}>{f}</li>)}</ul>
              </div>
            )}
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          <AddYourSchoolData schoolName={d.name} />
          <ExplainPanel detail={d} />
          <Panel>
            <h2 className="font-display text-xl mb-3">Where fixes could help</h2>
            <p className="text-sm text-muted mb-3">Ideas matched to the biggest driver here. Free ones first. Costs and benefits get modeled in the Fix planner.</p>
            <ul className="flex flex-col gap-3">
              {FIX_IDEAS[mainDriver].map((f) => (
                <li key={f.title} className="border-l-4 border-load-3 pl-3">
                  <span className="font-semibold">{f.title}</span> <span className="text-sm text-muted">· {f.cost}</span>
                  <p className="text-sm">{f.why}</p>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel>
            <h2 className="font-display text-xl mb-2">Room-by-room for this building?</h2>
            <p className="text-sm mb-3">Upload a photo of the evacuation map to get a private digital twin with calm routes. It stays on your device.</p>
            <Link to="/twin" className="text-accent font-semibold">Add your building →</Link>
          </Panel>
        </div>
      </div>
    </Page>
  );
}

const FIX_IDEAS: Record<"outside_noise" | "crowding" | "school_size", { title: string; cost: string; why: string }[]> = {
  crowding: [
    { title: "Staggered or longer passing periods", cost: "free", why: "Fewer students in the halls at once is the most direct way to cut crowding." },
    { title: "Early hallway release as an accommodation", cost: "free", why: "Leaving 2–3 minutes early lets a student avoid the peak crowd." },
    { title: "One-way hallways at the busiest junctions", cost: "free", why: "Less face-to-face crowding where corridors meet." },
  ],
  school_size: [
    { title: "Staggered passing periods by grade", cost: "free", why: "Splits one big crowd into smaller waves." },
    { title: "A quiet room students can reach between classes", cost: "low cost", why: "Gives somewhere to reset during the busiest times." },
  ],
  outside_noise: [
    { title: "Use quieter-side rooms for sensitive activities", cost: "free", why: "Rooms facing away from the road or flight path hear less." },
    { title: "Window seals and acoustic glazing on the noisy side", cost: "higher cost", why: "Facade upgrades reduce noise coming in from outside." },
  ],
};

function ExplainPanel({ detail }: { detail: SchoolDetail }) {
  const [variant, setVariant] = useState<"student" | "principal">("student");
  const [state, setState] = useState<{ kind: "idle" } | { kind: "loading" } | { kind: "ai"; text: string } | { kind: "plain"; text: string; reason: string } | { kind: "error"; text: string }>({ kind: "idle" });

  async function explain() {
    setState({ kind: "loading" });
    // Send only the numbers needed (no footprint geometry).
    // The AI sees the SenseTwin Score (higher = calmer), the same number the page shows.
    const { footprint: _f, score, ...rest } = detail;
    const school = { ...rest, sensetwin_score: { low: toScore(score[2]), likely: toScore(score[1]), high: toScore(score[0]), meaning: "0-100, higher = calmer" } };
    const r = await callClaude<{ text: string }>("explain", { variant, school });
    if (r.kind === "ai") setState({ kind: "ai", text: r.data.text });
    else if (r.kind === "demo") setState({ kind: "plain", text: plainSummary(detail), reason: r.reason });
    else setState({ kind: "error", text: r.message });
  }

  return (
    <Panel>
      <h2 className="font-display text-xl mb-3">Explain this school</h2>
      <div role="radiogroup" aria-label="Explain for" className="flex gap-2 mb-3">
        {(["student", "principal"] as const).map((v) => (
          <button key={v} role="radio" aria-checked={variant === v} onClick={() => setVariant(v)} className={`px-3 min-h-10 border ${variant === v ? "bg-accent text-on-accent border-accent" : "border-line"}`}>
            For a {v}
          </button>
        ))}
      </div>
      {state.kind === "idle" && <Button onClick={explain}>Explain in plain words</Button>}
      {state.kind === "loading" && <p className="text-muted">Writing…</p>}
      {state.kind === "ai" && (<><p>{state.text}</p><div className="mt-2"><AiTag /></div></>)}
      {state.kind === "plain" && (<><p>{state.text}</p><p className="mt-2 text-sm text-muted">AI is off right now ({state.reason.replaceAll("_", " ")}), so this summary was written by a simple template from the same numbers.</p></>)}
      {state.kind === "error" && <p className="text-accent">{state.text}</p>}
    </Panel>
  );
}

// Non-AI fallback: a template summary built only from the school's own numbers.
function plainSummary(d: SchoolDetail) {
  const [lo, med, hi] = d.score;
  const top = (Object.entries(d.drivers) as [keyof typeof DRIVER_LABEL, number][]).sort((a, b) => b[1] - a[1])[0][0];
  return `${d.name} has an estimated building-level SenseTwin Score of ${Math.round(toScore(med))} out of 100, where higher is calmer (likely ${Math.round(toScore(hi))}–${Math.round(toScore(lo))}). The factor that lowers it most is ${DRIVER_LABEL[top].toLowerCase()}. It has about ${d.inputs.m2_per_student[1]} m² of building per student and ${d.enrollment.toLocaleString()} students. These are estimates from public data, not measurements.`;
}

/*
  The score, worked out in one line with this school's own numbers (simplified: the real score is the middle of
  500 random draws, so the line is "about equal"). Weights are the default profile's, from config/national.yaml.
  Each part is rated 0-100, where 100 = the worst case for that part.
*/
const WEIGHTS = { outside_noise: 0.35, crowding: 0.45, school_size: 0.2 } as const;
function ScoreMath({ components, score }: { components: Record<keyof typeof WEIGHTS, [number, number, number]>; score: number }) {
  const part = (k: keyof typeof WEIGHTS) => Math.round(components[k][1] * 100);
  const n = part("outside_noise"), c = part("crowding"), z = part("school_size");
  const off = WEIGHTS.outside_noise * n + WEIGHTS.crowding * c + WEIGHTS.school_size * z;
  return (
    <div className="border-l-4 border-line pl-3 flex flex-col gap-1 text-sm" data-testid="score-math">
      <p className="font-semibold">How it's calculated (simplified)</p>
      <p className="font-mono">Score = 100 − (0.35 × outside noise + 0.45 × crowding + 0.20 × school size)</p>
      <p className="font-mono">
        This school: 100 − (0.35 × {n} + 0.45 × {c} + 0.20 × {z}) = 100 − {off.toFixed(0)} ≈ {score.toFixed(0)}
      </p>
      <p className="text-muted">Each part is rated 0–100 from public data (100 = the worst case for that part): outside traffic and aircraft noise that gets through the walls, space per student, and number of students.</p>
    </div>
  );
}

