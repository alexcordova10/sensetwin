import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import Page from "./Page";
import { AiTag, Button, Panel } from "../components/ui";
import SchoolMap from "../components/SchoolMap";
import Markdownish from "../components/Markdownish";
import { callClaude } from "../lib/api";
import { MY_BUILDING, forgetTwin, runTool, type Visual } from "../lib/assistantTools";
import { listTwins } from "../lib/twinstore";
import { useProfile } from "../store/profile";
import { useConfig } from "../store/config";

/*
  Planning assistant. Claude plans; the tools run here in the browser on SenseTwin's own data (see assistantTools.ts),
  so every number in an answer comes from a tool result. At most 10 tool calls per question (the server enforces it).
*/

type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; [k: string]: unknown };
type Msg = { role: "user" | "assistant"; content: string | Block[] };
type Shown = { kind: "user"; text: string } | { kind: "assistant"; text: string } | { kind: "tool"; text: string } | { kind: "note"; text: string };

const EXAMPLES = [
  "We have $15,000 for Thomas Jefferson High School for Science and Technology. What should we fix first?",
  "Compare Thomas Jefferson High for Science and Technology with Langley High School.",
  "What's the calmest way from my first classroom to the cafeteria at lunch in my building?",
];

const TOOL_LABEL: Record<string, (i: Record<string, unknown>) => string> = {
  search_schools: (i) => `Searched schools for “${i.query}”`,
  get_school: (i) => (i.school_id === MY_BUILDING ? "Looked at your building twin" : `Looked up school ${i.school_id}`),
  compare_schools: (i) => `Compared ${(i.school_ids as string[]).length} schools`,
  simulate_fix: (i) => `Simulated fixes: ${(i.fixes as string[]).join(", ") || "none"}`,
  run_optimizer: (i) => `Ran the fix planner with a $${Number(i.budget_usd).toLocaleString()} budget`,
  find_calm_route: (i) => `Found a calm route: ${i.from} → ${i.to} (${i.period})`,
  plan_my_day: () => "Planned routes for your day",
  list_my_spots: () => "Read your saved spots",
};

export default function Assistant() {
  const weights = useProfile((s) => s.profile.weights);
  const aiOn = useConfig((c) => c.config?.features.assistant ?? true);
  const navigate = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [shown, setShown] = useState<Shown[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [visual, setVisual] = useState<Visual | null>(null);
  const [hasTwin, setHasTwin] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    forgetTwin();
    listTwins().then((t) => setHasTwin(t.length > 0)).catch(() => undefined);
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }); // (newer browsers return a Promise here; never return it to React)
  }, [shown]);

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    setText("");
    const add = (s: Shown) => setShown((x) => [...x, s]);
    add({ kind: "user", text: question });
    let history: Msg[] = [...msgs, { role: "user", content: question }];
    // Each loop = one request to Claude. Tool results go back until Claude answers in words.
    for (let round = 0; round < 12; round++) {
      const r = await callClaude<{ content: Block[]; stop_reason: string }>("assistant", { messages: history });
      if (r.kind === "demo") {
        add({ kind: "note", text: `The AI assistant is unavailable right now (${r.reason.replaceAll("_", " ")}). You can still get the same numbers directly: the Fix planner, My day and each school's page use the same tools.` });
        history = msgs; // drop the unanswered question so the conversation stays valid
        break;
      }
      if (r.kind === "error") {
        add({ kind: "note", text: r.message });
        history = msgs;
        break;
      }
      const content = r.data.content;
      history = [...history, { role: "assistant", content }];
      for (const b of content) if (b.type === "text" && b.text?.trim()) add({ kind: "assistant", text: b.text });
      const uses = content.filter((b) => b.type === "tool_use");
      if (r.data.stop_reason !== "tool_use" || !uses.length) break;
      const results: Block[] = [];
      for (const u of uses) {
        add({ kind: "tool", text: (TOOL_LABEL[u.name!] ?? ((): string => u.name!))(u.input ?? {}) });
        try {
          const out = await runTool(u.name!, u.input ?? {}, { weights, onVisual: setVisual });
          results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: u.id, content: `Tool failed: ${(e as Error).message}`, is_error: true });
        }
      }
      history = [...history, { role: "user", content: results }];
    }
    setMsgs(history);
    setBusy(false);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask(text);
  };

  return (
    <Page title="Planning assistant" lead="Ask how to make a school calmer, or how to get around your own building. Every number in an answer comes from SenseTwin's own models, with its source." wide>
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <Panel className="flex flex-col gap-3 min-h-[28rem]">
          <ol className="flex flex-col gap-3 flex-1" aria-live="polite" data-testid="chat">
            {shown.length === 0 && (
              <li className="text-muted">
                <p className="mb-2">Try one of these:</p>
                <ul className="flex flex-col gap-2">
                  {EXAMPLES.map((ex) => (
                    <li key={ex}><button className="text-left text-accent underline" onClick={() => ask(ex)} disabled={!aiOn || busy}>{ex}</button></li>
                  ))}
                </ul>
                {!hasTwin && <p className="mt-3 text-sm">Questions about routes need your building: <Link to="/twin">add it</Link> (it stays on this device).</p>}
              </li>
            )}
            {shown.map((s, i) =>
              s.kind === "user" ? (
                <li key={i} className="self-end max-w-[85%] rounded-[var(--radius)] bg-accent text-white px-3 py-2">{s.text}</li>
              ) : s.kind === "assistant" ? (
                <li key={i} className="max-w-[95%]"><Markdownish text={s.text} /><AiTag /></li>
              ) : s.kind === "tool" ? (
                <li key={i} className="text-sm text-muted">⚙ {s.text}</li>
              ) : (
                <li key={i} role="status" className="text-sm rounded-[var(--radius-sm)] bg-sunk p-2">{s.text}</li>
              ),
            )}
            {busy && <li className="text-sm text-muted" role="status">Working…</li>}
          </ol>
          <div ref={endRef} />
          <form onSubmit={submit} className="flex gap-2">
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} placeholder={aiOn ? "Ask about a school or your building…" : "The assistant is turned off right now"} aria-label="Your question" disabled={!aiOn} className="flex-1 min-h-11 px-3 rounded-[var(--radius-sm)] border border-line bg-surface" />
            <Button type="submit" disabled={!aiOn || busy || !text.trim()}>Ask</Button>
          </form>
          <p className="text-xs text-muted">Your question and the tool results (public school data, or short summaries of your building, never the floor plan) go to Claude through our server. Answers are estimates, not measurements.</p>
        </Panel>

        <div className="flex flex-col gap-3">
          {visual?.kind === "route" ? (
            <Panel>
              <h2 className="font-semibold">Route on your map</h2>
              <p className="text-sm mt-1">{visual.text}</p>
              <Button className="mt-2" onClick={() => navigate("/twin", { state: { open: "__first__", route: { from: visual.from, to: visual.to, period: visual.period } } })}>Show on my map</Button>
            </Panel>
          ) : (
            <div className="h-80 rounded-[var(--radius)] overflow-hidden border border-line">
              <SchoolMap flyTo={visual?.kind === "school" ? { lon: visual.lon, lat: visual.lat, id: visual.id } : null} onSelect={(s) => navigate(`/school/${s.id}`)} />
            </div>
          )}
          {visual?.kind === "school" && <Link to={`/school/${visual.id}`} className="text-accent text-sm">Open {visual.name} →</Link>}
        </div>
      </div>
    </Page>
  );
}
