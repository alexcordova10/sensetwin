/*
  Private storage for building twins: ONLY in this browser (IndexedDB) plus an optional JSON file the user
  downloads. Never sent to our server, never shown to anyone else (a detailed school layout could help someone
  plan harm, so it stays with the person who uploaded it).
  Big arrays are gzip-compressed. The computed network (routing grid, doorways) is saved with the twin, so
  re-opening it doesn't recompute anything (target: under 1 second).
*/
import { del, get, keys, set } from "idb-keyval";
import { z } from "zod";
import type { Corrections } from "./floorplan/corrections";
import type { LabelMap, Region } from "./floorplan/segment";
import type { Network } from "./floorplan/network";
import type { Connector } from "./twin/floors";

export type Georef = { pairs: { px: [number, number]; lnglat: [number, number] }[]; affine?: number[] } | null;

export type SavedTwin = {
  version: 1;
  id: string;
  name: string;
  floor: string;
  createdAt: string;
  updatedAt: string;
  W: number;
  H: number;
  planJpeg: string; // data URL (lossless PNG) of the straightened plan, so re-segmenting gives identical spaces
  regions: Region[];
  scale: number;
  spacesLab: string; // gz+base64 Int32Array: stage-1 spaces (for the editor and rebuilds)
  labels: LabelMap; // labels used for the current twin (Claude's or provisional, plus edits)
  corrections: Corrections;
  aiLabels: boolean;
  twin: { lab: string; labels: LabelMap; network: Omit<Network, "grid" | "disp" | "width"> & { grid: string; disp: string; width: string }; provisional: boolean; repairs: { grown: number; slivers: number; splits: number } };
  georef: Georef;
  timings: Record<string, number>;
  connectors?: Connector[]; // stairs / elevators; the same name on two floors connects them
  // where this floor sits in the stacked 3D model, if the user placed it by hand (metres + degrees; see twin/align.ts)
  place?: FloorPlace;
  school?: SchoolLink; // which public school this building is (optional, set on My building)
};
// A saved building can be linked to one NCES school, so the school page and map can offer it.
export type SchoolLink = { id: string; name: string };
export type FloorPlace = { ox: number; oz: number; rot: number };

const SavedTwinSchema = z.object({ version: z.literal(1), id: z.string(), name: z.string(), W: z.number(), H: z.number(), planJpeg: z.string(), spacesLab: z.string(), twin: z.object({ lab: z.string() }).passthrough() }).passthrough();

async function gz(bytes: Uint8Array): Promise<string> {
  const cs = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  const buf = new Uint8Array(await new Response(cs).arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

async function gunz(b64: string): Promise<ArrayBuffer> {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const ds = new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(ds).arrayBuffer();
}

export const packI32 = (a: Int32Array) => gz(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
export const packU16 = (a: Uint16Array) => gz(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
export const packU8 = (a: Uint8Array) => gz(a);
export const unpackI32 = async (s: string) => new Int32Array(await gunz(s));
export const unpackU16 = async (s: string) => new Uint16Array(await gunz(s));
export const unpackU8 = async (s: string) => new Uint8Array(await gunz(s));

const KEY = (id: string) => `twin:${id}`;

// A small index of saved buildings (name, floor, date), so listing them never opens the multi-MB files.
export type Entry = { id: string; name: string; floor: string; updatedAt: string; school?: SchoolLink };
const INDEX = "twin-index";
async function readIndex(): Promise<Entry[]> {
  const idx = await get<Entry[]>(INDEX);
  if (idx) return idx;
  // first run after an update: build the index once from the saved files
  const out: Entry[] = [];
  for (const k of await keys()) {
    if (typeof k !== "string" || !k.startsWith("twin:")) continue;
    const t = await get<SavedTwin>(k);
    if (t) out.push({ id: t.id, name: t.name, floor: t.floor, updatedAt: t.updatedAt });
  }
  await set(INDEX, out);
  return out;
}

export async function saveTwin(t: SavedTwin) {
  const saved = { ...t, updatedAt: new Date().toISOString() };
  await set(KEY(t.id), saved);
  const idx = (await readIndex()).filter((e) => e.id !== t.id);
  await set(INDEX, [...idx, { id: saved.id, name: saved.name, floor: saved.floor, updatedAt: saved.updatedAt, school: saved.school }]);
}

export async function loadTwin(id: string): Promise<SavedTwin | null> {
  return (await get<SavedTwin>(KEY(id))) ?? null;
}

// Saved buildings linked to one school (for the school page and the home map panel).
export async function twinsForSchool(schoolId: string): Promise<Entry[]> {
  return (await listTwins()).filter((e) => e.school?.id === schoolId);
}

export async function listTwins(): Promise<Entry[]> {
  return [...(await readIndex())].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteTwin(id: string) {
  await del(KEY(id));
  await set(INDEX, (await readIndex()).filter((e) => e.id !== id));
}

export function downloadJson(t: SavedTwin) {
  const blob = new Blob([JSON.stringify(t)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${t.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${t.floor}.sensetwin.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function importJson(file: File): Promise<SavedTwin> {
  const parsed = SavedTwinSchema.safeParse(JSON.parse(await file.text()));
  if (!parsed.success) throw new Error("That file isn't a SenseTwin building file.");
  const t = parsed.data as unknown as SavedTwin;
  await saveTwin(t);
  return t;
}

// Rebuild the in-memory network from a saved twin (typed arrays unpacked).
export async function unpackNetwork(t: SavedTwin): Promise<Network & { lab: Int32Array }> {
  const n = t.twin.network;
  return { ...n, grid: await unpackU16(n.grid), disp: await unpackU16(n.disp), width: await unpackU8(n.width), lab: await unpackI32(t.twin.lab) } as Network & { lab: Int32Array };
}

// The saved plan image (a PNG data URL) back into pixels.
export async function dataUrlToImageData(url: string, W: number, H: number): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, W, H);
  return ctx.getImageData(0, 0, W, H);
}
