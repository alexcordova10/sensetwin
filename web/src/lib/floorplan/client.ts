// Main-thread wrapper around the floor plan worker: promise-based calls, one worker per page.
import type { Corrections } from "./corrections";
import type { Region, LabelMap } from "./segment";
import type { Twin } from "./pipeline";

export type SpacesResult = { W: number; H: number; lab: Int32Array; regions: Region[]; scale: number; provisional: LabelMap; plan: Uint8ClampedArray; timings: Record<string, number> };
export type TwinResult = { twin: Twin; timings: Record<string, number> };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/cv.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.type === "error") p.reject(new Error(e.data.message));
      else p.resolve(e.data);
    };
  }
  return worker;
}

/*
  Start the worker (and with it the ~16 MB OpenCV.js download + WebAssembly compile) in the background, so it is
  ready by the time the user picks a photo and clicks "Read my floor plan". Called when the upload form appears.
  Changes nothing about the results, only when the loading happens.
*/
export function warmUpFloorPlanReader() {
  getWorker();
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    getWorker().postMessage({ ...msg, id }, transfer);
  });
}

export function segmentPlan(image: ImageData, corners?: [number, number][]) {
  return call<SpacesResult>({ type: "segment", image, corners });
}

export function buildTwinInWorker(labels: LabelMap, corrections: Corrections, provisional = false) {
  return call<TwinResult>({ type: "build", labels, corrections, provisional });
}
