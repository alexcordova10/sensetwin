import { create } from "zustand";
import { del, get, keys, set } from "idb-keyval";
import { useProfile, DEFAULT_PROFILE, type Profile } from "./profile";
import { listTwins, loadTwin, saveTwin, type SavedTwin } from "../lib/twinstore";
import { dirtySince, markClean, markDirty } from "../lib/syncmark";

/*
  Accounts, in the browser.
  - Personal data (profile, bell schedule, phone calibration, default school, spots + sound readings for each building) is kept
    in this browser AND synced to your account, so it follows you between phone and laptop.
  - Buildings (floor plans + twins) are saved encrypted to your account too, and download on any device where
    you sign in. Only you can read them.
  - Personalization features (My building, My day, Profile, saving readings) need an account.
*/

export type Account = { id: string; email: string; role: "user" | "admin" };
type Synced = { profile?: Profile; schedule?: unknown; calibration?: number; homeSchool?: unknown; user?: Record<string, unknown>; savedAt?: string };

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
  // read only the small personal keys (never the multi-MB building files)
  for (const k of await keys()) {
    const key = String(k);
    if (key === "profile") out.profile = await get<Profile>(key);
    else if (key === "schedule") out.schedule = await get(key);
    else if (key === "calibration") out.calibration = await get<number>(key);
    else if (key === "homeSchool") out.homeSchool = await get(key);
    else if (key.startsWith("user:")) out.user![key.slice(5)] = await get(key);
  }
  return out;
}

// Put the account's data into this browser (replacing what's here).
async function apply(d: Synced | null) {
  if (!d) return;
  if (d.profile) await set("profile", d.profile);
  if (d.schedule) await set("schedule", d.schedule);
  if (d.calibration != null) await set("calibration", d.calibration);
  if (d.homeSchool) await set("homeSchool", d.homeSchool);
  for (const [id, u] of Object.entries(d.user ?? {})) await set(`user:${id}`, u);
  await useProfile.getState().load();
}

// Personal data removed from this browser on sign-out (shared computers). Buildings stay unless asked.
async function clearPersonal(alsoBuildings: boolean) {
  for (const k of await keys()) {
    const key = String(k);
    if (["profile", "schedule", "calibration", "homeSchool"].includes(key) || key.startsWith("user:") || (alsoBuildings && (key.startsWith("twin:") || key.startsWith("labels:") || key === "twin-index"))) await del(key);
  }
  useProfile.setState({ profile: DEFAULT_PROFILE });
}

type State = {
  account: Account | null;
  buildingsVersion: number; // goes up whenever buildings arrive from the account (pages re-list them)
  pullingBuildings: boolean;
  loaded: boolean;
  syncing: boolean;
  lastSync: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  signUp: (email: string, password: string, age13: boolean) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  /** Google's ID token -> signed in, or "needAge" when it'd be a new account and 13+ isn't confirmed yet. */
  signInGoogle: (credential: string, age13?: boolean) => Promise<"ok" | "needAge">;
  signOut: (alsoBuildings?: boolean) => Promise<void>;
  deleteAccount: () => Promise<void>;
  push: () => Promise<void>;
};

let timer: ReturnType<typeof setTimeout> | undefined;

// Who was signed in last time, remembered on this device so pages and the header show instantly; the server
// check (which can take a few seconds when the server is waking up) runs in the background and corrects it.
const CACHE = "st_account";
function cachedAccount(): Account | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "null");
  } catch {
    return null;
  }
}
function remember(a: Account | null) {
  try {
    if (a) localStorage.setItem(CACHE, JSON.stringify(a));
    else localStorage.removeItem(CACHE);
  } catch {
    /* storage blocked: fine, we just won't be instant */
  }
}

export const useAccount = create<State>((setState, getState) => ({
  account: cachedAccount(),
  buildingsVersion: 0,
  pullingBuildings: false,
  loaded: Boolean(cachedAccount()),
  syncing: false,
  lastSync: null,
  error: null,
  refresh: async () => {
    try {
      const r = await api<{ account: Account | null; data: Synced | null }>("GET");
      setState({ account: r.account, loaded: true }); // signed in right away; anything slower happens after
      remember(r.account);
      if (r.account) {
        // Changes made here that the account hasn't received yet win (send them up); otherwise the account's copy
        // is the newest (maybe from another device), so take it.
        if (dirtySince()) getState().push();
        else if (r.data) await apply(r.data);
        pullAccountTwins().catch(() => undefined); // your buildings: several MB, so in the background
      }
    } catch {
      setState({ loaded: true }); // offline or server asleep: keep what we remembered; features retry later
    }
  },
  signUp: async (email, password, age13) => {
    const r = await api<{ account: Account }>("POST", { action: "signup", email, password, age13 });
    setState({ account: r.account, loaded: true });
    remember(r.account);
    getState().push(); // anything already on this device becomes part of the new account (in the background)
    listTwins().then((ts) => ts.reduce((p, t) => p.then(() => pushAccountTwin(t.id)).catch(() => undefined), Promise.resolve())).catch(() => undefined);
  },
  signIn: async (email, password) => {
    const r = await api<{ account: Account; data: Synced | null }>("POST", { action: "signin", email, password });
    setState({ account: r.account, loaded: true });
    remember(r.account);
    if (r.data) await apply(r.data);
    else getState().push();
    pullAccountTwins().catch(() => undefined);
  },
  signInGoogle: async (credential, age13) => {
    const r = await api<{ needAge?: boolean; account?: Account; created?: boolean; data?: Synced | null }>("POST", { action: "google", credential, age13 });
    if (r.needAge || !r.account) return "needAge";
    setState({ account: r.account, loaded: true });
    remember(r.account);
    if (r.created) {
      // new account: same as signing up (this device's data becomes part of it)
      getState().push();
      listTwins().then((ts) => ts.reduce((p, t) => p.then(() => pushAccountTwin(t.id)).catch(() => undefined), Promise.resolve())).catch(() => undefined);
    } else {
      if (r.data) await apply(r.data);
      else getState().push();
      pullAccountTwins().catch(() => undefined);
    }
    return "ok";
  },
  signOut: async (alsoBuildings = false) => {
    const role = getState().account?.role;
    await getState().push().catch(() => undefined);
    if (role === "admin") await fetch("/api/admin-logout", { method: "POST", headers: { "x-csrf-token": csrf("admin") } }).catch(() => undefined);
    await api("POST", { action: "signout" }).catch(() => undefined);
    remember(null);
    markClean();
    await clearPersonal(alsoBuildings);
    setState({ account: null, lastSync: null });
  },
  deleteAccount: async () => {
    await api("POST", { action: "delete" });
    remember(null);
    await clearPersonal(false);
    setState({ account: null, lastSync: null });
  },
  push: async () => {
    const a = getState().account;
    if (!a) return;
    setState({ syncing: true });
    const started = Date.now();
    try {
      await api("PUT", { data: await gather() }, "/api/account", a.role);
      if ((dirtySince() ?? 0) <= started) markClean(); // nothing changed while we were sending
      setState({ lastSync: new Date().toISOString(), error: null });
    } catch (e) {
      setState({ error: (e as Error).message });
    } finally {
      setState({ syncing: false });
    }
  },
}));

// Called after any personal data changes: save to the account a moment later (several quick changes = one save).
// The device remembers it has unsent changes, so a reload in that moment never loses them.
export function personalDataChanged() {
  if (!useAccount.getState().account) return;
  markDirty();
  clearTimeout(timer);
  timer = setTimeout(() => useAccount.getState().push(), 1200);
}


// Leaving or hiding the page: send any waiting changes now instead of in a second.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && dirtySince()) {
      clearTimeout(timer);
      useAccount.getState().push();
    }
  });
}

// ---- your buildings, saved (encrypted) to your account so they open on any device ----
export async function pullAccountTwins() {
  const role = useAccount.getState().account?.role;
  if (!role) return;
  useAccount.setState({ pullingBuildings: true });
  try {
    const r = await api<{ twins: { id: string; updatedAt: string }[] }>("GET", undefined, "/api/twins", role);
    for (const m of r.twins) {
      const local = await loadTwin(m.id);
      if (local && local.updatedAt >= m.updatedAt) continue;
      const file = await fetch(`/api/twins?id=${encodeURIComponent(m.id)}`).then((x) => x.text());
      await saveTwin(JSON.parse(file) as SavedTwin);
      useAccount.setState((s) => ({ buildingsVersion: s.buildingsVersion + 1 }));
    }
  } finally {
    useAccount.setState({ pullingBuildings: false });
  }
}

// Uploads in ~0.5 MB pieces. A dropped connection on one piece is retried (up to 4 tries, waiting a bit longer
// each time), so a flaky network doesn't fail the whole save.
export async function pushAccountTwin(id: string, onProgress?: (done: number, total: number) => void) {
  const role = useAccount.getState().account?.role;
  if (!role) return;
  const t = await loadTwin(id);
  if (!t) return;
  const file = JSON.stringify(t), size = 500_000, parts = Math.ceil(file.length / size);
  for (let i = 0; i < parts; i++) {
    for (let attempt = 1; ; attempt++) {
      try {
        await api("PUT", { id: t.id, name: t.name, floor: t.floor, part: i, parts, data: file.slice(i * size, (i + 1) * size) }, "/api/twins", role);
        break;
      } catch (e) {
        if (attempt >= 4 || /sign in|session|Security check|can save up to|storage is full/i.test((e as Error).message)) throw e;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    onProgress?.(i + 1, parts);
  }
}

useAccount.getState().refresh();

export async function deleteAccountTwin(id: string) {
  const role = useAccount.getState().account?.role;
  if (role) await api("POST", { action: "delete", id }, "/api/twins", role);
}
