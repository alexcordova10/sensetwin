import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useAccount } from "../store/account";
import * as Switch from "@radix-ui/react-switch";
import Page from "./Page";
import { Button, Panel } from "../components/ui";
import { adminFetch } from "../lib/api";

/*
  Admin control page (/admin). Only linked from the footer.
  Everything here talks to /api/admin-*; the server checks the session cookie and CSRF token on every call.
  The Claude API key can be pasted and saved, but it is never sent back: we only ever show its last 4 characters.
*/

type Feature = "floorplan" | "profile" | "assistant" | "explain";
const FEATURES: Feature[] = ["floorplan", "profile", "assistant", "explain"];

type Settings = {
  features: Record<Feature, boolean>;
  models: Record<Feature, string>;
  dailyCaps: Record<Feature, number>;
  maxTokens: Record<Feature, number>;
  maxImageBytes: number;
  maxToolCallsPerTurn: number;
  monthlyBudgetUsd: number;
  prices: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }>;
  site: { demoOverride: boolean; bannerText: string; featuredStates: string[]; dataVersion: string };
};
type Snapshot = {
  settings: Settings;
  key: { set: boolean; last4?: string; savedAt?: string };
  storage: "connected" | "temporary";
  choices: { models: string[]; recommended: Record<Feature, string>; labels: Record<Feature, string> };
  explainCacheCount: number;
  encryption?: { scheme: string; oldRecordsLeft: number };
};
type Usage = {
  days: { day: string; values: Record<string, number> }[];
  monthSpendUsd: number;
  monthlyBudgetUsd: number;
  audit: { at: string; action: string; ip: string }[];
};

export default function Admin() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [state, setState] = useState<"loading" | "signed-out" | "ready">("loading");
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    const [s, u] = await Promise.all([adminFetch<Snapshot>("/api/admin-settings"), adminFetch<Usage>("/api/admin-usage")]);
    if (!s.ok) {
      setState("signed-out");
      if (s.status !== 401) setNotice({ tone: "error", text: s.message });
      return;
    }
    setSnap(s.data);
    if (u.ok) setUsage(u.data);
    setState("ready");
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Send one admin action, then refresh the page's data from the server's answer.
  async function act(body: unknown, success: string) {
    const r = await adminFetch<Snapshot>("/api/admin-settings", body);
    if (r.ok) {
      setSnap(r.data);
      setNotice({ tone: "ok", text: success });
      const u = await adminFetch<Usage>("/api/admin-usage");
      if (u.ok) setUsage(u.data);
    } else {
      setNotice({ tone: "error", text: r.message });
      if (r.status === 401) setState("signed-out");
    }
    return r.ok;
  }

  if (state === "loading") return <Page title="Admin"><p className="text-muted">Loading…</p></Page>;
  if (state === "signed-out") return <SignIn notice={notice} onSignedIn={() => { setNotice(null); load(); }} />;
  if (!snap) return null;

  const s = snap.settings;
  const update = (patch: (draft: Settings) => void, msg: string) => {
    const next = structuredClone(s);
    patch(next);
    return act({ action: "update", settings: next }, msg);
  };

  return (
    <Page title="Admin" wide>
      <div className="flex flex-wrap items-center gap-3 -mt-4 mb-6">
        <StatusPill ok={snap.storage === "connected"}>{snap.storage === "connected" ? "Storage connected" : "Storage not connected: settings won't be kept"}</StatusPill>
        <StatusPill ok={snap.key.set && !s.site.demoOverride}>{snap.key.set && !s.site.demoOverride ? "AI features live" : "Demo mode"}</StatusPill>
        <Button
          variant="quiet"
          className="ml-auto"
          onClick={async () => {
            await adminFetch("/api/admin-logout", {});
            await useAccount.getState().refresh();
            setState("signed-out");
            setNotice({ tone: "ok", text: "Signed out." });
          }}
        >
          Sign out
        </Button>
      </div>

      {notice && (
        <div role="status" className={`mb-6 rounded-[var(--radius)] px-4 py-3 ${notice.tone === "ok" ? "bg-load-0 text-ink" : "bg-accent-soft text-accent"}`}>
          {notice.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <ApiKeyPanel snap={snap} act={act} />

        <Panel>
          <h2 className="font-display text-xl mb-4">AI features</h2>
          <ul className="flex flex-col gap-4">
            {FEATURES.map((f) => (
              <li key={f} className="flex flex-col gap-2 border-b border-line pb-4 last:border-0 last:pb-0">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor={`sw-${f}`} className="font-semibold">{snap.choices.labels[f]}</label>
                  <Toggle id={`sw-${f}`} checked={s.features[f]} onChange={(v) => update((d) => { d.features[f] = v; }, `${snap.choices.labels[f]} turned ${v ? "on" : "off"}.`)} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <label className="text-muted" htmlFor={`model-${f}`}>Model</label>
                  <select
                    id={`model-${f}`}
                    value={s.models[f]}
                    onChange={(e) => update((d) => { d.models[f] = e.target.value; }, "Model updated.")}
                    className="min-h-10 rounded-[var(--radius-sm)] border border-line bg-surface px-2 font-mono"
                  >
                    {snap.choices.models.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                  {s.models[f] !== snap.choices.recommended[f] && (
                    <button className="text-accent underline" onClick={() => update((d) => { d.models[f] = snap.choices.recommended[f]; }, "Back to the recommended model.")}>
                      Use recommended
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <LimitsPanel s={s} update={update} />
        <UsagePanel usage={usage} s={s} />

        <Panel>
          <h2 className="font-display text-xl mb-4">Site</h2>
          <div className="flex items-center justify-between gap-4 mb-4">
            <label htmlFor="sw-demo" className="font-semibold">Force demo mode <span className="block text-sm font-normal text-muted">Use saved example answers even with a key.</span></label>
            <Toggle id="sw-demo" checked={s.site.demoOverride} onChange={(v) => update((d) => { d.site.demoOverride = v; }, v ? "Demo mode forced on." : "Demo mode override off.")} />
          </div>
          <SaveField label="Banner text (optional)" initial={s.site.bannerText} onSave={(v) => update((d) => { d.site.bannerText = v; }, "Banner saved.")} />
          <SaveField label="Featured states (comma separated, e.g. VA, MD)" initial={s.site.featuredStates.join(", ")} onSave={(v) => update((d) => { d.site.featuredStates = v.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean); }, "Featured states saved.")} />
          <SaveField label="Data version note" initial={s.site.dataVersion} onSave={(v) => update((d) => { d.site.dataVersion = v; }, "Data version saved.")} />
          <div className="mt-4 flex items-center justify-between gap-4">
            <span>“Explain this school” cache: <strong className="tabular-nums">{snap.explainCacheCount}</strong> saved answers</span>
            <Button variant="quiet" onClick={() => act({ action: "clear_explain_cache" }, "Explanation cache cleared.")}>Clear cache</Button>
          </div>
          {snap.encryption && (
            <div className="mt-4 flex items-center justify-between gap-4" data-testid="encryption">
              <span>
                Encryption: <strong>{snap.encryption.scheme}</strong>
                <span className="block text-sm text-muted">
                  {snap.encryption.oldRecordsLeft
                    ? `${snap.encryption.oldRecordsLeft} records still use the old AES format (they also upgrade when next opened).`
                    : "Every stored record uses post-quantum encryption."}
                </span>
              </span>
              {snap.encryption.oldRecordsLeft > 0 && (
                <Button variant="quiet" onClick={() => act({ action: "reencrypt" }, "Stored data re-encrypted.")}>Re-encrypt stored data</Button>
              )}
            </div>
          )}
        </Panel>

        <Panel>
          <h2 className="font-display text-xl mb-4">Audit log</h2>
          {usage?.audit.length ? (
            <ol className="max-h-80 overflow-auto font-mono text-sm divide-y divide-line">
              {usage.audit.map((e, i) => (
                <li key={i} className="py-1.5 flex gap-3">
                  <time className="text-muted shrink-0">{new Date(e.at).toLocaleString()}</time>
                  <span>{e.action.replaceAll("_", " ")}</span>
                  <span className="ml-auto text-muted" title="Hashed network id">#{e.ip}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted">No admin actions yet.</p>
          )}
        </Panel>
      </div>
    </Page>
  );
}

function SignIn({ notice, onSignedIn }: { notice: { tone: string; text: string } | null; onSignedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await adminFetch("/api/admin-login", { password });
    setBusy(false);
    setPassword("");
    if (r.ok) {
      await useAccount.getState().refresh(); // the team admin is also an account: update the header, load TJ buildings
      onSignedIn();
    } else setError(r.message);
  }
  return (
    <Page title="Admin sign-in" lead="For the SenseTwin team only.">
      <form onSubmit={submit} className="flex flex-col gap-4 max-w-sm">
        {notice && <p role="status" className="text-muted">{notice.text}</p>}
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="min-h-12 px-4 rounded-[var(--radius)] border border-line bg-surface" />
        </label>
        {error && <p role="alert" className="text-accent">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
    </Page>
  );
}

function ApiKeyPanel({ snap, act }: { snap: Snapshot; act: (b: unknown, msg: string) => Promise<boolean> }) {
  const [key, setKey] = useState("");
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  return (
    <Panel>
      <h2 className="font-display text-xl mb-1">Claude API key</h2>
      <p className="text-sm text-muted mb-4">Stored encrypted on the server. After saving, only the last 4 characters are ever shown.</p>
      {snap.key.set ? (
        <p className="mb-4">
          Saved key: <span className="font-mono">sk-ant-…{snap.key.last4}</span>
          <span className="block text-sm text-muted">saved on {new Date(snap.key.savedAt!).toLocaleString()}</span>
        </p>
      ) : (
        <p className="mb-4 text-muted">No key saved. The site is in demo mode.</p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act({ action: "save_key", key }, "Key saved.")) setKey("");
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">{snap.key.set ? "Replace key" : "Paste key"}</span>
          <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" className="min-h-12 px-4 rounded-[var(--radius)] border border-line bg-surface font-mono" />
        </label>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!key}>Save key</Button>
          <Button
            type="button"
            variant="quiet"
            disabled={!snap.key.set || testing}
            onClick={async () => {
              setTesting(true);
              const r = await adminFetch<{ ok: boolean; message: string }>("/api/admin-test-key", {});
              setTesting(false);
              setTest(r.ok ? r.data : { ok: false, message: r.message });
            }}
          >
            {testing ? "Testing…" : "Test connection"}
          </Button>
          {snap.key.set && (
            <Button type="button" variant="quiet" onClick={() => confirm("Remove the key? The site goes back to demo mode.") && act({ action: "remove_key" }, "Key removed. Demo mode is on.")}>
              Remove key
            </Button>
          )}
        </div>
      </form>
      {test && <p role="status" className={`mt-3 ${test.ok ? "" : "text-accent"}`}>{test.ok ? "✓ " : ""}{test.message}</p>}
      <p className="mt-4 text-sm text-muted">Reminder: set a monthly spend limit in the Anthropic Console too.</p>
    </Panel>
  );
}

function LimitsPanel({ s, update }: { s: Settings; update: (p: (d: Settings) => void, msg: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState(s);
  useEffect(() => setDraft(s), [s]);
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const labels: Record<Feature, string> = { floorplan: "Floor plan reads (per tile)", assistant: "Assistant messages", profile: "Profile parses", explain: "Explanations" };
  return (
    <Panel>
      <h2 className="font-display text-xl mb-4">Limits</h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          update((d) => {
            d.dailyCaps = draft.dailyCaps;
            d.maxTokens = draft.maxTokens;
            d.maxImageBytes = draft.maxImageBytes;
            d.maxToolCallsPerTurn = draft.maxToolCallsPerTurn;
            d.monthlyBudgetUsd = draft.monthlyBudgetUsd;
          }, "Limits saved.");
        }}
      >
        <table className="text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="font-normal pb-2">Feature</th>
              <th className="font-normal pb-2">Per visitor / day</th>
              <th className="font-normal pb-2">Max output tokens</th>
            </tr>
          </thead>
          <tbody>
            {FEATURES.map((f) => (
              <tr key={f}>
                <td className="py-1 pr-2">{labels[f]}</td>
                <td className="py-1 pr-2"><NumInput label={`${labels[f]} daily cap`} value={draft.dailyCaps[f]} onChange={(v) => setDraft({ ...draft, dailyCaps: { ...draft.dailyCaps, [f]: num(v) } })} /></td>
                <td className="py-1"><NumInput label={`${labels[f]} max tokens`} value={draft.maxTokens[f]} onChange={(v) => setDraft({ ...draft, maxTokens: { ...draft.maxTokens, [f]: num(v) } })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid sm:grid-cols-3 gap-4 text-sm">
          <label className="flex flex-col gap-1">Max image size (KB)<NumInput label="Max image size" value={Math.round(draft.maxImageBytes / 1000)} onChange={(v) => setDraft({ ...draft, maxImageBytes: num(v) * 1000 })} /></label>
          <label className="flex flex-col gap-1">Assistant tool calls per question<NumInput label="Tool calls" value={draft.maxToolCallsPerTurn} onChange={(v) => setDraft({ ...draft, maxToolCallsPerTurn: num(v) })} /></label>
          <label className="flex flex-col gap-1">Monthly budget (USD)<NumInput label="Monthly budget" value={draft.monthlyBudgetUsd} step="1" onChange={(v) => setDraft({ ...draft, monthlyBudgetUsd: num(v) })} /></label>
        </div>
        <p className="text-sm text-muted">When estimated spend this month reaches the budget, AI features switch to demo mode automatically.</p>
        <Button type="submit" className="self-start">Save limits</Button>
      </form>
    </Panel>
  );
}

function UsagePanel({ usage, s }: { usage: Usage | null; s: Settings }) {
  if (!usage) return <Panel><h2 className="font-display text-xl">Usage & cost</h2><p className="text-muted">Loading…</p></Panel>;
  const pct = Math.min(100, (usage.monthSpendUsd / Math.max(usage.monthlyBudgetUsd, 0.01)) * 100);
  const sum = (f: Feature, field: string) => usage.days.reduce((a, d) => a + (d.values[`${f}:${field}`] ?? 0), 0);
  return (
    <Panel>
      <h2 className="font-display text-xl mb-4">Usage & cost (last 30 days)</h2>
      <p className="mb-2">
        This month: <strong className="tabular-nums">${usage.monthSpendUsd.toFixed(2)}</strong> of ${usage.monthlyBudgetUsd.toFixed(0)} budget
        <span className="block text-sm text-muted">Estimated from token counts × the price table. Your Anthropic invoice is the real number.</span>
      </p>
      <div className="h-3 rounded-full bg-sunk mb-5" role="img" aria-label={`${pct.toFixed(0)}% of monthly budget used`}>
        <div className="h-3 rounded-full bg-load-4" style={{ width: `${pct}%` }} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="font-normal pb-2">Feature</th><th className="font-normal pb-2">Calls</th><th className="font-normal pb-2">Tokens in / out</th><th className="font-normal pb-2">Cache reads</th><th className="font-normal pb-2">Errors</th><th className="font-normal pb-2">Cost</th>
            </tr>
          </thead>
          <tbody>
            {FEATURES.map((f) => (
              <tr key={f} className="border-t border-line">
                <td className="py-1.5 pr-2">{f}</td>
                <td>{sum(f, "calls")}</td>
                <td>{sum(f, "in").toLocaleString()} / {sum(f, "out").toLocaleString()}</td>
                <td>{(sum(f, "cache_read") + 0).toLocaleString()}{f === "explain" ? ` (+${sum(f, "cache_hits")} saved answers)` : ""}</td>
                <td>{sum(f, "errors")}</td>
                <td>${sum(f, "usd").toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer">Price table (USD per million tokens)</summary>
        <ul className="mt-2 font-mono">
          {Object.entries(s.prices).map(([m, p]) => <li key={m}>{m}: in ${p.input} · out ${p.output} · cache read ${p.cacheRead}</li>)}
        </ul>
        <p className="mt-1 text-muted">Defaults are Anthropic's published prices (Dec 2026). Check platform.claude.com/pricing before relying on them.</p>
      </details>
    </Panel>
  );
}

function Toggle({ id, checked, onChange }: { id: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Switch.Root id={id} checked={checked} onCheckedChange={onChange} className="relative h-7 w-12 shrink-0 rounded-full bg-sunk border border-line data-[state=checked]:bg-accent transition-colors">
      <Switch.Thumb className="block h-5 w-5 translate-x-1 rounded-full bg-surface shadow transition-transform data-[state=checked]:translate-x-6" />
    </Switch.Root>
  );
}

function NumInput({ label, value, onChange, step = "1" }: { label: string; value: number; onChange: (v: string) => void; step?: string }) {
  return <input aria-label={label} type="number" min={0} step={step} value={value} onChange={(e) => onChange(e.target.value)} className="w-28 min-h-10 rounded-[var(--radius-sm)] border border-line bg-surface px-2" />;
}

function SaveField({ label, initial, onSave }: { label: string; initial: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  return (
    <form className="flex flex-col gap-1.5 mb-3" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <label className="text-sm font-semibold">{label}</label>
      <div className="flex gap-2">
        <input value={v} onChange={(e) => setV(e.target.value)} className="flex-1 min-h-10 rounded-[var(--radius-sm)] border border-line bg-surface px-3" />
        <Button type="submit" variant="quiet" disabled={v === initial}>Save</Button>
      </div>
    </form>
  );
}

function StatusPill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm ${ok ? "bg-load-0" : "bg-accent-soft text-accent"}`}>
      <span aria-hidden="true">{ok ? "●" : "○"}</span>
      {children}
    </span>
  );
}
