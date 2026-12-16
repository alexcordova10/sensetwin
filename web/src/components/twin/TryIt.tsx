import { Button, Panel, SourceTag } from "../ui";
import { toScore } from "../../lib/score";
import { hasChanges, NO_FIXES, type Fixes, type TwinRoom } from "../../lib/twin/model";

/*
  "Try it": change the building and watch the twin react (colors, sound flow, routes all recompute live).
  Make a room louder or fuller, make the hallways busier, or try fixes. Nothing here is saved; it's a sandbox.
  The score line compares the building now with the building before any changes, for this time of day.
*/
export default function TryIt({ room, fixes, setFixes, load, baseLoad, anyChange }: { room: TwinRoom | null; fixes: Fixes; setFixes: (f: Fixes) => void; load?: number; baseLoad?: number; anyChange?: boolean }) {
  const toggle = (key: "louder" | "fuller" | "panels", i: number) => {
    const list = fixes[key] ?? [];
    setFixes({ ...fixes, [key]: list.includes(i) ? list.filter((x) => x !== i) : [...list, i] });
  };
  const canChangeRoom = room && !["hallway", "lobby", "outdoor", "unknown"].includes(room.type);
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button aria-pressed={on} onClick={onClick} className={`px-3 min-h-9 border text-sm text-left ${on ? "bg-accent text-on-accent border-accent" : "border-line"}`}>{label}</button>
  );
  const changed = anyChange ?? hasChanges(fixes); // (anyChange: changes on other floors count too)
  return (
    <Panel className="flex flex-col gap-3" data-testid="try-it">
      <h2 className="font-display text-xl">Try it</h2>
      <p className="text-sm text-muted">Change the building and watch the colors, sound flow and routes update. Nothing is saved.</p>
      {canChangeRoom ? (
        <div className="flex flex-col gap-1.5" role="group" aria-label={`Change ${room.name}`}>
          <strong className="text-sm">{room.name}</strong>
          {chip(fixes.louder?.includes(room.i) ?? false, "Make it louder (+10 dB)", () => toggle("louder", room.i))}
          {chip(fixes.fuller?.includes(room.i) ?? false, "Pack it fuller (2× people)", () => toggle("fuller", room.i))}
          {chip(fixes.panels.includes(room.i), "Add acoustic wall panels", () => toggle("panels", room.i))}
        </div>
      ) : (
        <p className="text-sm">Click a room to make it louder, fuller, or quieter.</p>
      )}
      <div className="flex flex-col gap-1.5" role="group" aria-label="Whole building">
        <strong className="text-sm">Whole building</strong>
        {chip(Boolean(fixes.busyHalls), "Busier hallways (1.5× people)", () => setFixes({ ...fixes, busyHalls: !fixes.busyHalls }))}
        {chip(fixes.stagger, "Stagger passing periods", () => setFixes({ ...fixes, stagger: !fixes.stagger }))}
        {chip(fixes.lunchSplit, "Split lunch into two shifts", () => setFixes({ ...fixes, lunchSplit: !fixes.lunchSplit }))}
      </div>
      {load != null && (
        <p className="text-sm" data-testid="try-it-score" role="status">
          Building score now <strong className="tabular-nums">{Math.round(toScore(load))}/100</strong>
          {changed && baseLoad != null && <> (before your changes {Math.round(toScore(baseLoad))}/100)</>} <SourceTag kind="simulated" />
        </p>
      )}
      {changed && <Button variant="quiet" onClick={() => setFixes({ ...NO_FIXES })}>Undo all changes</Button>}
    </Panel>
  );
}
