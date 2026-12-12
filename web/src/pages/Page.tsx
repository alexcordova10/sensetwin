import type { ReactNode } from "react";

// Standard page frame: a display-serif title, an optional one-line purpose, then content.
export default function Page({ title, lead, children, wide = false }: { title: string; lead?: string; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={`mx-auto ${wide ? "max-w-7xl" : "max-w-3xl"} px-4 md:px-6 py-8 md:py-12`}>
      <h1 className="font-display text-[2rem] md:text-[2.5rem] leading-tight">{title}</h1>
      {lead && <p className="mt-2 text-muted text-lg max-w-prose">{lead}</p>}
      <div className="mt-8">{children}</div>
    </div>
  );
}
