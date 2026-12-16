import type { ButtonHTMLAttributes, ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { SOURCES, type SourceKind } from "../lib/sources";

/* Small shared building blocks. Kept in one file so the whole visual language is easy to review. */

export function Button({
  variant = "primary",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "quiet" }) {
  const base = "inline-flex items-center justify-center gap-2 min-h-11 px-4 font-semibold transition-colors disabled:opacity-50";
  const look =
    variant === "primary"
      ? "bg-accent text-on-accent hover:bg-accent-hover"
      : "bg-transparent text-ink border border-line hover:bg-sunk";
  return <button className={`${base} ${look} ${className}`} {...rest} />;
}

export function Panel({ children, className = "", ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return <section {...rest} className={`bg-surface border border-line p-5 ${className}`}>{children}</section>;
}

// A source tag: glyph + label in the mono face. Hover/focus explains what the source means.
export function SourceTag({ kind }: { kind: SourceKind }) {
  const s = SOURCES[kind];
  return (
    <Tooltip.Root delayDuration={200}>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          className="inline-flex items-center gap-1 font-mono text-[0.75rem] leading-none px-1.5 py-1 bg-sunk text-muted whitespace-nowrap"
        >
          <span aria-hidden="true">{s.glyph}</span>
          {s.label}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={6} className="max-w-64 bg-ink text-surface text-sm px-3 py-2 ">
          {s.explain}
          <Tooltip.Arrow className="fill-ink" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function AiTag() {
  return (
    <span className="inline-flex items-center font-mono text-[0.75rem] leading-none px-1.5 py-1 bg-accent-soft text-accent">
      AI-generated
    </span>
  );
}

/*
  Estimate: the signature component. A number is never shown alone: it comes with its
  80% range drawn as a band on a scale, an optional target tick (e.g. 0.6 s echo target), and its source.
*/
export function Estimate({
  label,
  value,
  low,
  high,
  unit,
  min,
  max,
  source,
  target,
  digits = 0,
}: {
  label: string;
  value: number;
  low: number;
  high: number;
  unit: string;
  min: number;
  max: number;
  source: SourceKind;
  target?: { value: number; label: string };
  digits?: number;
}) {
  const pct = (v: number) => `${(Math.min(Math.max((v - min) / (max - min), 0), 1) * 100).toFixed(2)}%`;
  const f = (v: number) => v.toFixed(digits);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <span className="text-muted">{label}</span>
        <SourceTag kind={source} />
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[1.875rem] font-bold leading-none tabular-nums">{f(value)}</span>
        <span className="text-muted">{unit}</span>
      </div>
      <div
        className="relative h-3 bg-sunk"
        role="img"
        aria-label={`${label}: about ${f(value)} ${unit}, likely between ${f(low)} and ${f(high)}${target ? `; target ${f(target.value)}` : ""}`}
      >
        <div className="absolute inset-y-0 bg-load-3/45" style={{ left: pct(low), width: `calc(${pct(high)} - ${pct(low)})` }} />
        <div className="absolute -inset-y-1 w-[3px] bg-ink" style={{ left: `calc(${pct(value)} - 1.5px)` }} />
        {target && <div className="absolute -inset-y-1.5 w-0 border-l-2 border-dashed border-accent" style={{ left: pct(target.value) }} />}
      </div>
      <div className="flex justify-between font-mono text-[0.75rem] text-muted">
        <span>likely {f(low)}–{f(high)} {unit}</span>
        {target && <span className="text-accent">┊ {target.label}</span>}
      </div>
    </div>
  );
}

// Score value at each color boundary of the plasma scale, left (most load, 0, yellow) to right (calmest, 100, deep blue).
const SCORE_TICKS = [0, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100];
const tickLabel = (v: number) => String(Math.round(v));

// The 8 plasma colors as a bar with the SenseTwin Score under every color boundary. Children are drawn on top
// (for the school page: the school's likely range and its score marker).
function PlasmaScale({ height = "h-3", children }: { height?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <div className={`relative flex ${height}`}>
        {[7, 6, 5, 4, 3, 2, 1, 0].map((i) => (
          <div key={i} className="flex-1" style={{ background: `var(--load-${i})` }} />
        ))}
        {children}
      </div>
      <div className="relative h-4 font-mono text-[0.7rem] text-muted tabular-nums" aria-hidden="true">
        {SCORE_TICKS.map((v, i) => (
          <span key={v} className="absolute top-0" style={{ left: `${(i / 8) * 100}%`, transform: i === 0 ? "none" : i === 8 ? "translateX(-100%)" : "translateX(-50%)" }}>
            {tickLabel(v)}
          </span>
        ))}
      </div>
    </div>
  );
}

// The map legend (plasma): bright yellow on the left = most sensory load (score 0), deep blue on the right = calmest (score 100).
export function LoadLegend({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-col gap-1 ${className}`} role="img" aria-label="Color scale: bright yellow on the left is a SenseTwin Score of 0 (most sensory load), deep blue on the right is 100 (calmest)">
      <PlasmaScale />
      <div className="flex justify-between text-sm text-muted">
        <span>more sensory load</span>
        <span>calmer</span>
      </div>
    </div>
  );
}

/*
  The SenseTwin Score on the same color scale as the map: 0 (most load, yellow) on the left, 100 (calm, deep blue) on the right.
  White band = the likely range (80% of the 500 draws); black-and-white line = the middle estimate.
*/
export function ScoreBar({ label, value, low, high, source }: { label: string; value: number; low: number; high: number; source: SourceKind }) {
  const pos = (score: number) => `${Math.min(Math.max(score, 0), 100)}%`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <span className="text-muted">{label}</span>
        <SourceTag kind={source} />
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[1.875rem] font-bold leading-none tabular-nums">{value.toFixed(0)}</span>
        <span className="text-muted">/100</span>
      </div>
      <div role="img" aria-label={`${label}: about ${value.toFixed(0)} out of 100, likely between ${low.toFixed(0)} and ${high.toFixed(0)}`}>
        <PlasmaScale height="h-4">
          <div className="absolute inset-y-0 bg-white/35 border-y-2 border-white" style={{ left: pos(low), width: `calc(${pos(high)} - ${pos(low)})` }} />
          <div className="absolute -inset-y-1.5 w-[4px] bg-ink border-x border-white" style={{ left: `calc(${pos(value)} - 2px)` }} />
        </PlasmaScale>
      </div>
      <div className="font-mono text-[0.75rem] text-muted">likely {low.toFixed(0)}–{high.toFixed(0)} /100</div>
    </div>
  );
}

// An empty state never just says "nothing here": it tells you what to do next.
export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 py-10 max-w-prose">
      <h2 className="font-display text-2xl">{title}</h2>
      <div className="text-muted">{children}</div>
      {action}
    </div>
  );
}
