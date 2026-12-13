import { create } from "zustand";
import { del, entries, get, set } from "idb-keyval";
import { useProfile, DEFAULT_PROFILE, type Profile } from "./profile";
import { loadTwin, saveTwin, type SavedTwin } from "../lib/twinstore";

/*
  Accounts, in the browser.
  - Personal data (profile, bell schedule, phone calibration, spots + sound readings for each building) is kept
    in this browser AND synced to your account, so it follows you between phone and laptop.
  - Floor plans/buildings are NOT synced: they stay on the device where you added them.
    Exception: the team admin account, whose demo buildings (TJHSST) are saved encrypted to the admin account.
  - Personalization features (My building, My day, Profile, saving readings) need an account.
*/

export type Account = { id: string; email: string; role: "user" | "admin" };
type Synced = { profile?: Profile; schedule?: unknown; calibration?: number; user?: Record<string, unknown>; savedAt?: string };

const readCookie = (name: string) => document.cookie.split("; ").find((c) => c.startsWith(name + "="))?.split("=")[1] ?? "";
const csrf = (role?: string) => (role === "admin" ? readCookie("st_csrf") : readCookie("st_ucsrf")) || readCookie("st_ucsrf") || readCookie("st_csrf");

async function api<T>(method: string, body?: unknown, path = "/api/account", role?: string): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(method !== "GET" ? { "x-csrf-token": csrf(role) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Something went wrong.");
  return j as T;
}

// Everything personal in this browser, as one object (buildings excluded).
async function gather(): Promise<Synced> {
  const out: Synced = { user: {}, savedAt: new Date().toISOString() };
  for (const [k, v] of await entries()) {
    const key = String(k);
    if (key === "profile") out.profile = v as Profile;
    else if (key === "schedule") out.schedule = v;
    else if (key === "calibration") out.calibration = v as number;
    else if (key.startsWith("user:")) out.user![key.slice(5)] = v;
  }
  return out;
}

// Put the account's data into this browser (replacing what's here).
async function apply(d: Synced | null) {
  if (!d) return;
  if (d.profile) await set("profile", d.profile);
  if (d.schedule) await set("schedule", d.schedule);
  if (d.calibration != null) await set("calibration", d.calibration);
  for (const [id, u] of Object.entries(d.user ?? {})) await set(`user:${id}`, u);
  await useProfile.getState().load();
}

// Personal data removed from this browser on sign-out (shared computers). Buildings stay unless asked.
async function clearPersonal(alsoBuildings: boolean) {
  for (const [k] of await entries()) {
    const key = String(k);
    if (["profile", "schedule", "calibration"].includes(key) || key.startsWith("user:") || (alsoBuildings && (key.startsWith("twin:") || key.startsWith("labels:")))) await del(key);
  }
  useProfile.setState({ profile: DEFAULT_PROFILE });
}

type State = {
  account: Account | null;
  loaded: boolean;
  syncing: boolean;
  lastSync: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  signUp: (email: string, password: string, age13: boolean) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: (alsoBuildings?: boolean) => Promise<void>;
  deleteAccount: () => Promise<void>;
  push: () => Promise<void>;
};

let timer: ReturnType<typeof setTimeout> | undefined;

export const useAccount = create<State>((setState, getState) => ({
  account: null,
  loaded: false,
  syncing: false,
  lastSync: null,
  error: null,
  refresh: async () => {
    try {
      const r = await api<{ account: Account | null; data: Synced | null }>("GET");
      setState({ account: r.account, loaded: true }); // signed in right away; anything slower happens after
      if (r.account) {
        // first visit on this device: take the account's data; otherwise keep local and push it up
        if (r.data && !(await get("profile")) && !(await get("schedule"))) await apply(r.data);
        if (r.account.role === "admin") pullAdminTwins().catch(() => undefined); // several MB: in the background
      }
    } catch {
      setState({ account: null, loaded: true }); // offline or no API: features that need an account say so
    }
  },
  signUp: async (email, password, age13) => {
    const r = await api<{ account: Account }>("POST", { action: "signup", email, password, age13 });
    setState({ account: r.account, loaded: true });
    getState().push(); // anything already on this device becomes part of the new account (in the background)
  },
  signIn: async (email, password) => {
    const r = await api<{ account: Account; data: Synced | null }>("POST", { action: "signin", email, password });
    setState({ account: r.account, loaded: true });
    if (r.data) await apply(r.data);
    else getState().push();
  },
  signOut: async (alsoBuildings = false) => {
    const role = getState().account?.role;
    await getState().push().catch(() => undefined);
    if (role === "admin") await fetch("/api/admin-logout", { method: "POST", headers: { "x-csrf-token": csrf("admin") } }).catch(() => undefined);
    await api("POST", { action: "signout" }).catch(() => undefined);
    await clearPersonal(alsoBuildings || role === "admin");
    setState({ account: null, lastSync: null });
  },
  deleteAccount: async () => {
    await api("POST", { action: "delete" });
    await clearPersonal(false);
    setState({ account: null, lastSync: null });
  },
  push: async () => {
    const a = getState().account;
    if (!a) return;
    setState({ syncing: true });
    try {
      await api("PUT", { data: await gather() }, "/api/account", a.role);
      setState({ lastSync: new Date().toISOString(), error: null });
    } catch (e) {
      setState({ error: (e as Error).message });
    } finally {
      setState({ syncing: false });
    }
  },
}));

// Called after any personal data changes: save to the account a moment later (several quick changes = one save).
export function personalDataChanged() {
  if (!useAccount.getState().account) return;
  clearTimeout(timer);
  timer = setTimeout(() => useAccount.getState().push(), 1200);
}

// ---- team admin: demo buildings saved (encrypted) to the admin account ----
export async function pullAdminTwins() {
  const r = await api<{ twins: { id: string; updatedAt: string }[] }>("GET", undefined, "/api/admin-twin", "admin");
  for (const m of r.twins) {
    const local = await loadTwin(m.id);
    if (local && local.updatedAt >= m.updatedAt) continue;
    const file = await fetch(`/api/admin-twin?id=${encodeURIComponent(m.id)}`).then((x) => x.text());
    const t = JSON.parse(file) as SavedTwin;
    await saveTwin(t);
  }
}

// Uploads in ~0.5 MB pieces. A dropped connection on one piece is retried (up to 4 tries, waiting a bit longer
// each time), so a flaky network doesn't fail the whole save.
export async function pushAdminTwin(id: string, onProgress?: (done: number, total: number) => void) {
  if (useAccount.getState().account?.role !== "admin") return;
  const t = await loadTwin(id);
  if (!t) return;
  const file = JSON.stringify(t), size = 500_000, parts = Math.ceil(file.length / size);
  for (let i = 0; i < parts; i++) {
    for (let attempt = 1; ; attempt++) {
      try {
        await api("PUT", { id: t.id, name: t.name, floor: t.floor, part: i, parts, data: file.slice(i * size, (i + 1) * size) }, "/api/admin-twin", "admin");
        break;
      } catch (e) {
        if (attempt >= 4 || /sign in|session|Security check/i.test((e as Error).message)) throw e;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    onProgress?.(i + 1, parts);
  }
}

useAccount.getState().refresh();
