import RequireAccount from "../components/RequireAccount";
import { useEffect, useState } from "react";
import * as Slider from "@radix-ui/react-slider";
import Page from "./Page";
import { AiTag, Button, Panel } from "../components/ui";
import { callClaude, demoResponse } from "../lib/api";
import { DEFAULT_PROFILE, useProfile, type Profile as ProfileT } from "../store/profile";
import { useConfig } from "../store/config";
import type { Weights } from "../lib/twin/model";

/*
  Your sensory profile: describe what's hard for you in your own words (Claude turns ONLY what you said into
  weights and asks you to confirm), or set the sliders yourself. Every score on the site is then weighted for you.
  Stored only in this browser. Never a diagnosis.
*/

type ProfileAnswer = { weights: Weights; flags: string[]; confirm_sentence: string };
type DemoExamples = { examples: { text: string; result: ProfileAnswer }[] };

const FLAG_LABEL: Record<string, string> = {
  sudden_loud_sounds: "sudden loud sounds", constant_background_noise: "constant background noise", echo: "echo", crowds: "crowds",
  close_contact: "being bumped / close contact", transitions: "transitions between places", bright_or_flickering_light: "bright or flickering light",
  smells: "smells", none_stated: "nothing specific",
};

export default function ProfilePage() {
  return (
    <RequireAccount title="Your sensory profile">
      <Profile />
    </RequireAccount>
  );
}

function Profile() {
  const { profile, setProfile } = useProfile();
  const aiOn = useConfig((c) => c.config?.features.profile ?? true);
  const [text, setText] = useState(profile.description);
  const [pending, setPending] = useState<ProfileAnswer | null>(null);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "loading" } | { kind: "demo"; reason: string } | { kind: "error"; msg: string }>({ kind: "idle" });
  const [examples, setExamples] = useState<DemoExamples["examples"]>([]);
  const [draft, setDraft] = useState<Weights>(profile.weights);
  useEffect(() => setDraft(profile.weights), [profile.weights]);
  useEffect(() => {
    demoResponse<DemoExamples>("profile").then((d) => setExamples(d?.examples ?? []));
  }, []);

  async function ask() {
    setState({ kind: "loading" });
    setPending(null);
    const r = await callClaude<ProfileAnswer>("profile", { text });
    if (r.kind === "ai") {
      setPending(r.data);
      setState({ kind: "idle" });
    } else if (r.kind === "demo") setState({ kind: "demo", reason: r.reason });
    else setState({ kind: "error", msg: r.message });
  }

  const [saved, setSaved] = useState(false);
  const apply = async (p: ProfileT) => {
    setSaved(false);
    setPending(null);
    await setProfile(p);
    setSaved(true);
  };

  return (
    <Page title="Your sensory profile" lead="Tell us what's hard for you, in your own words or with sliders. Every score on the site is then weighted for you. Saved only on this device.">
      <div className="flex flex-col gap-6">
        <Panel className="flex flex-col gap-3">
          <h2 className="font-display text-xl">Describe it in your own words</h2>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">For example: “Sudden loud sounds like bells are the worst for me. Crowds are okay if they're quiet.”</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={1500} className="px-3 py-2 rounded-[var(--radius)] border border-line bg-surface text-base" aria-label="What is hard for you at school?" />
          </label>
          <div className="flex flex-wrap gap-3 items-center">
            <Button onClick={ask} disabled={!aiOn || text.trim().length < 3 || state.kind === "loading"}>{state.kind === "loading" ? "Reading…" : "Suggest my settings"}</Button>
            <span className="text-xs text-muted">Your words go once through our server to Claude and aren't stored. {aiOn ? "" : "(AI is turned off right now: use the sliders.)"}</span>
          </div>
          {state.kind === "error" && <p className="text-accent text-sm" role="alert">{state.msg}</p>}
          {state.kind === "demo" && (
            <div className="rounded-[var(--radius-sm)] bg-sunk p-3 text-sm flex flex-col gap-2" role="status">
              <p>AI is unavailable right now ({state.reason.replaceAll("_", " ")}). You can use the sliders below, or start from an example (these are examples, not generated for your words):</p>
              <ul className="flex flex-col gap-2">
                {examples.map((ex) => (
                  <li key={ex.text}>
                    <button className="text-left underline text-accent" onClick={() => setPending(ex.result)}>“{ex.text}”</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {pending && (
            <div className="rounded-[var(--radius)] border border-accent p-4 flex flex-col gap-2" data-testid="profile-confirm">
              <p className="text-lg">{pending.confirm_sentence}</p>
              <p className="text-sm text-muted">Noise {pct(pending.weights.noise)} · Echo {pct(pending.weights.echo)} · Crowding {pct(pending.weights.crowding)}{pending.flags.filter((f) => f !== "none_stated").length ? ` · also noted: ${pending.flags.filter((f) => f !== "none_stated").map((f) => FLAG_LABEL[f] ?? f).join(", ")}` : ""}</p>
              {pending.flags.includes("bright_or_flickering_light") && <p className="text-xs text-muted">Lighting isn't measured in SenseTwin yet, so it's noted but doesn't change scores.</p>}
              <div><AiTag /></div>
              <div className="flex gap-2 flex-wrap">
                <Button onClick={() => apply({ weights: pending.weights, flags: pending.flags, description: text, confirm: pending.confirm_sentence, source: "ai" })}>Yes, use this</Button>
                <Button variant="quiet" onClick={() => { setDraft(pending.weights); setPending(null); }}>Adjust with sliders</Button>
              </div>
            </div>
          )}
        </Panel>

        <Panel className="flex flex-col gap-4">
          <h2 className="font-display text-xl">Or set it yourself</h2>
          {(["noise", "echo", "crowding"] as const).map((k) => (
            <div key={k}>
              <div className="flex justify-between"><span className="font-semibold">{k === "noise" ? "Loud noise" : k === "echo" ? "Echo (sound that lingers)" : "Crowding"}</span><span className="tabular-nums text-muted">{pct(draft[k])}</span></div>
              <div className="flex justify-between text-xs text-muted"><span>doesn't bother me</span><span>very hard for me</span></div>
              <Slider.Root className="relative flex items-center h-8" min={0} max={1} step={0.05} value={[draft[k]]} onValueChange={([v]) => setDraft({ ...draft, [k]: v })} aria-label={`How much ${k} bothers you`}>
                <Slider.Track className="relative h-2 flex-1 rounded-full bg-sunk"><Slider.Range className="absolute h-2 rounded-full bg-load-3" /></Slider.Track>
                <Slider.Thumb aria-label={`How much ${k} bothers you`} className="block h-6 w-6 rounded-full bg-accent border-2 border-surface shadow" />
              </Slider.Root>
            </div>
          ))}
          <div className="flex gap-2 flex-wrap">
            <Button onClick={() => apply({ ...profile, weights: draft, source: "manual" })}>Save my profile</Button>
            <Button variant="quiet" onClick={() => { apply(DEFAULT_PROFILE); setText(""); }}>Reset to equal</Button>
          </div>
        </Panel>

        <Panel>
          <h2 className="font-semibold mb-2">Your profile now {saved && <span role="status" className="text-sm font-normal text-muted">· Saved on this device.</span>}</h2>
          <p>{profile.source === "default" ? "Everyone's default: noise, echo and crowding count equally." : profile.confirm || "Your own slider settings."}</p>
          <p className="text-sm text-muted mt-1">Noise {pct(profile.weights.noise)} · Echo {pct(profile.weights.echo)} · Crowding {pct(profile.weights.crowding)} {profile.source === "ai" && <AiTag />}</p>
          <p className="text-sm text-muted mt-2">On the school map there's no echo data for whole buildings, so your noise and crowding settings re-weight those scores. In your own building twin, all three count.</p>
        </Panel>
      </div>
    </Page>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
