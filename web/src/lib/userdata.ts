/*
  Everything a person adds is stored in this browser (IndexedDB): their buildings, spots, sound readings
  (numbers only, never audio), schedule, profile and calibration. When signed in, everything EXCEPT buildings
  (floor plans) is also synced, encrypted, to their account (store/account.ts). "Export my data" downloads it
  all as one file; "Delete all my data" erases it here and the account's copy.
*/
import { clear, del, entries, get, set } from "idb-keyval";
import { markDirty } from "./syncmark";
import acoustics from "../data/acoustics.json";
import type { Period, Spot } from "./twin/model";

export type RoomReadingRec = { L?: number; RT?: number; l10?: number; at: string; seconds: number };
export type CellReadingRec = { x: number; y: number; period: Period; L: number; at: string };
export type TwinUserData = { spots: Spot[]; readings: Record<string, RoomReadingRec>; cellReadings: CellReadingRec[] };
export const EMPTY_USER: TwinUserData = { spots: [], readings: {}, cellReadings: [] };

export async function loadUserData(twinId: string): Promise<TwinUserData> {
  try {
    return (await get<TwinUserData>(`user:${twinId}`)) ?? { ...EMPTY_USER };
  } catch {
    return { ...EMPTY_USER };
  }
}
export async function saveUserData(twinId: string, d: TwinUserData) {
  markDirty(); // before writing: a reload mid-save must never let the account's older copy win
  await set(`user:${twinId}`, d);
  changed();
}

// ---- bell schedule + classes ----
export type Block = { name: string; start: string; end: string; lunch?: boolean };
export type BellPreset = { name: string; source: string; week: Record<string, string>; days: Record<string, { label: string; blocks: Block[] }> };
export const BELL_PRESETS = (acoustics as unknown as { bell_presets: Record<string, BellPreset> }).bell_presets;

export type MySchedule = {
  preset: string; // key of BELL_PRESETS, or "custom"
  custom?: BellPreset;
  twinId?: string;
  // room for each block name, per day type (e.g. anchor / blue / red)
  rooms: Record<string, Record<string, string>>;
};
export const DEFAULT_SCHEDULE: MySchedule = { preset: "tjhsst", rooms: {} };

export async function loadSchedule(): Promise<MySchedule> {
  try {
    return (await get<MySchedule>("schedule")) ?? DEFAULT_SCHEDULE;
  } catch {
    return DEFAULT_SCHEDULE;
  }
}
export const saveSchedule = (s: MySchedule) => (markDirty(), set("schedule", s).then(changed));

export const loadCalibration = async () => {
  try {
    return (await get<number>("calibration")) ?? 100;
  } catch {
    return 100;
  }
};
export const saveCalibration = (v: number) => (markDirty(), set("calibration", v).then(changed));

// ---- default school: the home page opens on it (synced to the account like the schedule) ----
export type HomeSchool = { id: string; name: string; lon: number; lat: number };
export async function loadHomeSchool(): Promise<HomeSchool | null> {
  try {
    return (await get<HomeSchool>("homeSchool")) ?? null;
  } catch {
    return null;
  }
}
export const saveHomeSchool = (s: HomeSchool | null) => (markDirty(), (s ? set("homeSchool", s) : del("homeSchool")).then(changed));

// ---- export / delete ----
export async function exportAll(): Promise<Blob> {
  const all: Record<string, unknown> = {};
  for (const [k, v] of await entries()) all[String(k)] = v;
  const data = { app: "SenseTwin", exported: new Date().toISOString(), note: "Your data from this browser. Building files include your floor plan: keep this file private.", data: all };
  return new Blob([JSON.stringify(data)], { type: "application/json" });
}

export async function deleteAll() {
  await clear();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
}

export async function storedSummary() {
  const out = { buildings: 0, spots: 0, readings: 0, savedLabels: 0, schedule: false, profile: false };
  for (const [k, v] of await entries()) {
    const key = String(k);
    if (key.startsWith("twin:")) out.buildings++;
    else if (key.startsWith("user:")) {
      const u = v as TwinUserData;
      out.spots += u.spots?.length ?? 0;
      out.readings += Object.keys(u.readings ?? {}).length + (u.cellReadings?.length ?? 0);
    } else if (key.startsWith("labels:")) out.savedLabels++;
    else if (key === "schedule") out.schedule = true;
    else if (key === "profile") out.profile = true;
  }
  return out;
}

// Tell the account (if signed in) to sync. Imported lazily so this file has no dependency on the account store.
function changed() {
  import("../store/account").then((m) => m.personalDataChanged()).catch(() => undefined);
}

// The user's own readings for one building, in the form the sensory model uses (they replace the estimates).
export async function modelReadings(twinId: string) {
  const u = await loadUserData(twinId);
  return {
    readings: Object.fromEntries(Object.entries(u.readings).map(([k, v]) => [k, { L: v.L, RT: v.RT }])),
    cellReadings: u.cellReadings.map((c) => ({ x: c.x, y: c.y, period: c.period, L: c.L })),
  };
}
