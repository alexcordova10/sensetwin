// Main-thread wrapper around the routing worker (one per page).
import type { RoomValues, TwinData } from "./model";
import type { Route } from "./routing";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (v: never) => void>();

function w() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/routing.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      p(e.data as never);
    };
  }
  return worker;
}

export function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, ((d: { type: string; message?: string }) => (d.type === "error" ? reject(new Error(d.message)) : resolve(d as T))) as never);
    w().postMessage({ ...msg, id }, transfer);
  });
}

// cells = load per grid cell (-1 = not a hallway spot), cellsL = dBA per hallway cell, load = average load now,
// baseLoad = the same before any fixes / "Try it" changes (only when there are some)
export type Computed = { rooms: [number, RoomValues | null][]; cells: Float32Array; cellsL: Float32Array; load: number; baseLoad?: number; quiet: number[]; ms: number };
export type RouteResult = { none?: true; calm: Route; short: Route; alts: Route[]; change: { changed: boolean; diffPct: number; text: string } | null; ghost: number[] | null; onlyWay: boolean; ms: number };

export const initTwin = (data: TwinData) => call<{ ms: number; cellM: number }>({ type: "init", data });
