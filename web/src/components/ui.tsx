import type { ButtonHTMLAttributes, ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { SOURCES, type SourceKind } from "../lib/sources";

/* Small shared building blocks. Kept in one file so the whole visual language is easy to review. */

export function Button({
  variant = "primary",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "quiet" }) {
  const base = "inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-[var(--radius)] font-semibold transition-colors disabled:opacity-50";
  const look =
    variant === "primary"
      ? "bg-accent text-white hover:bg-accent-hover"
      : "bg-transparent text-ink border border-line hover:bg-sunk";
  return <button className={`${base} ${look} ${className}`} {...rest} />;
}

export function Panel({ children, className = "", ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return <section {...rest} className={`bg-surface border border-line rounded-[var(--radius)] p-5 ${className}`}>{children}</section>;
}

// A source tag: glyph + label in the mono face. Hover/focus explains what the source means.
export function SourceTag({ kind }: { kind: SourceKind }) {
  const s = SOURCES[kind];
  return (
    <Tooltip.Root delayDuration={200}>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          className="inline-flex items-center gap-1 font-mono text-[0.75rem] leading-none px-1.5 py-1 rounded-[var(--radius-sm)] bg-sunk text-muted whitespace-nowrap"
        >
          <span aria-hidden="true">{s.glyph}</span>
          {s.label}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={6} className="max-w-64 bg-ink text-surface text-sm px-3 py-2 rounded-[var(--radius-sm)]">
          {s.explain}
          <Tooltip.Arrow className="fill-ink" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function AiTag() {
  return (
    <span className="inline-flex items-center font-mono text-[0.75rem] leading-none px-1.5 py-1 rounded-[var(--radius-sm)] bg-accent-soft text-accent">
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
        className="relative h-3 rounded-full bg-sunk"
        role="img"
        aria-label={`${label}: about ${f(value)} ${unit}, likely between ${f(low)} and ${f(high)}${target ? `; target ${f(target.value)}` : ""}`}
      >
        <div className="absolute inset-y-0 rounded-full bg-load-3/45" style={{ left: pct(low), width: `calc(${pct(high)} - ${pct(low)})` }} />
        <div className="absolute -inset-y-1 w-[3px] rounded bg-ink" style={{ left: `calc(${pct(value)} - 1.5px)` }} />
        {target && <div className="absolute -inset-y-1.5 w-0 border-l-2 border-dashed border-accent" style={{ left: pct(target.value) }} />}
      </div>
      <div className="flex justify-between font-mono text-[0.75rem] text-muted">
        <span>likely {f(low)}–{f(high)} {unit}</span>
        {target && <span className="text-accent">┊ {target.label}</span>}
      </div>
    </div>
  );
}

// The map legend: light = calm (high SenseTwin Score), dark = more sensory load (low score).
export function LoadLegend({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <div className="flex h-3 rounded-full overflow-hidden" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <div key={i} className="flex-1" style={{ background: `var(--load-${i})` }} />
        ))}
      </div>
      <div className="flex justify-between text-sm text-muted">
        <span>calmer · score 100</span>
        <span>score 0 · more sensory load</span>
      </div>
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
