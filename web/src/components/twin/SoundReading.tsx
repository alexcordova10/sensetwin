import { useEffect, useState, type ChangeEvent } from "react";
import { Button, SourceTag } from "../ui";
import { analyzeSamples, decodeAudio, record, type Analysis } from "../../lib/audio";
import { loadCalibration, saveCalibration } from "../../lib/userdata";
import { PERIOD_LABEL, type Period } from "../../lib/twin/model";

/*
  Take a sound reading for the selected room/hallway at the selected time of day. Audio is analyzed in this browser
  and discarded immediately; only the numbers are kept (and only on this device).
*/
export default function SoundReading({ placeName, period, onSave, existing }: {
  placeName: string;
  period: Period;
  onSave: (r: { L: number; l10: number; RT?: number; seconds: number }) => void;
  existing?: { L?: number; RT?: number; at: string } | null;
}) {
  const [cal, setCal] = useState(100);
  const [clap, setClap] = useState(false);
  const [secs, setSecs] = useState(15);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "recording"; s: number } | { kind: "analyzing" } | { kind: "done"; a: Analysis } | { kind: "error"; msg: string }>({ kind: "idle" });

  useEffect(() => {
    loadCalibration().then(setCal);
  }, []);

  async function analyze(blob: Blob) {
    setState({ kind: "analyzing" });
    try {
      const { samples, sampleRate } = await decodeAudio(blob);
      if (samples.length / sampleRate < 3) throw new Error("Recording too short: use 10-30 seconds.");
      const a = analyzeSamples(samples, sampleRate, { clap, calOffset: cal });
      setState({ kind: "done", a }); // the audio itself is not kept anywhere
    } catch (e) {
      setState({ kind: "error", msg: e instanceof Error ? e.message : "Couldn't read that audio file." });
    }
  }

  async function rec() {
    try {
      const blob = await record(secs, (s) => setState({ kind: "recording", s }));
      await analyze(blob);
    } catch {
      setState({ kind: "error", msg: "Microphone not available. Allow microphone access, or upload a recording instead." });
    }
  }

  return (
    <div className="border-t border-line pt-3 flex flex-col gap-2" data-testid="sound-reading">
      <h3 className="font-semibold">Sound reading: {placeName}, {PERIOD_LABEL[period].toLowerCase()}</h3>
      <p className="text-xs text-muted">Analyzed on this device; the audio is thrown away and only the numbers are kept. Don't record conversations, and follow your school's rules about recording.</p>
      {existing && <p className="text-sm">Your saved reading: {existing.L != null && <strong className="tabular-nums">{Math.round(existing.L)} dBA</strong>}{existing.RT != null && <> · echo <strong className="tabular-nums">{existing.RT.toFixed(2)} s</strong></>} <SourceTag kind="reading" /></p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={clap} onChange={(e) => setClap(e.target.checked)} /> Clap test (one sharp clap in a quiet room, to measure echo)</label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm flex items-center gap-1">Length <select value={secs} onChange={(e) => setSecs(Number(e.target.value))} className="min-h-9 rounded-[var(--radius-sm)] border border-line bg-surface px-1"><option value={10}>10 s</option><option value={15}>15 s</option><option value={30}>30 s</option></select></label>
        <Button variant="quiet" onClick={rec} disabled={state.kind === "recording" || state.kind === "analyzing"}>{state.kind === "recording" ? `Recording… ${secs - state.s} s` : "Record"}</Button>
        <label className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-[var(--radius)] border border-line cursor-pointer hover:bg-sunk font-semibold">
          Upload audio
          <input type="file" accept="audio/*" className="sr-only" onChange={(e: ChangeEvent<HTMLInputElement>) => e.target.files?.[0] && analyze(e.target.files[0])} />
        </label>
      </div>
      {state.kind === "analyzing" && <p className="text-sm text-muted" role="status">Analyzing on this device…</p>}
      {state.kind === "error" && <p className="text-sm text-accent" role="alert">{state.msg}</p>}
      {state.kind === "done" && (
        <div className="rounded-[var(--radius-sm)] bg-sunk p-3 text-sm flex flex-col gap-1" role="status">
          <span>Level <strong className="tabular-nums">{Math.round(state.a.dbA)} dBA</strong> ({state.a.dbfsA.toFixed(1)} dBFS A-weighted + {cal} dB phone offset) <SourceTag kind="reading" /></span>
          <span>Loud moments (L10) <strong className="tabular-nums">{Math.round(state.a.l10)} dBA</strong></span>
          {clap && (state.a.rt60 != null ? <span>Echo time <strong className="tabular-nums">{state.a.rt60.toFixed(2)} s</strong> (clap, T20 × 3)</span> : <span className="text-accent">Echo not measured: {state.a.rtNote}</span>)}
          <Button className="self-start mt-1" onClick={() => { onSave({ L: state.a.dbA, l10: state.a.l10, RT: state.a.rt60 ?? undefined, seconds: state.a.seconds }); setState({ kind: "idle" }); }}>Use this reading</Button>
          <span className="text-xs text-muted">It replaces the estimate for this place at this time of day (hallway readings blend in within 10 m).</span>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer">Phone calibration offset</summary>
        <label className="flex items-center gap-2 mt-1">Offset (dB) <input type="number" value={cal} onChange={(e) => { const v = Number(e.target.value); setCal(v); saveCalibration(v); }} className="w-20 min-h-9 px-2 rounded-[var(--radius-sm)] border border-line bg-surface" /></label>
        <span className="text-xs text-muted">Default 100 dB is a rough typical value: phones differ, so readings are labeled uncalibrated. If you can compare with a real sound meter, adjust it here, or use the step-by-step calibration on the <a href="/meter" className="text-accent underline">Sound meter</a> page.</span>
      </details>
    </div>
  );
}
