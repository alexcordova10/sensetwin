// Talking to our own server (/api). The browser never sees the Claude API key.

export type Feature = "floorplan" | "profile" | "assistant" | "explain";

export type PublicConfig = {
  features: Record<Feature, boolean>;
  demo: boolean;
  bannerText: string;
  featuredStates: string[];
  dataVersion: string;
};

const OFFLINE_CONFIG: PublicConfig = {
  features: { floorplan: true, profile: true, assistant: true, explain: true },
  demo: true,
  bannerText: "",
  featuredStates: ["VA"],
  dataVersion: "",
};

export async function getPublicConfig(): Promise<PublicConfig> {
  try {
    const r = await fetch("/api/public-config");
    if (!r.ok) return OFFLINE_CONFIG;
    return (await r.json()) as PublicConfig;
  } catch {
    return OFFLINE_CONFIG; // e.g. local `vite dev` without the API: behave like demo mode
  }
}

export type ClaudeOutcome<T> =
  | { kind: "ai"; data: T; cached?: boolean }
  | { kind: "demo"; reason: string }
  | { kind: "error"; message: string; status: number };

// Call one of the four AI features through our proxy.
// "demo" means: no key, budget reached, or AI unavailable; the caller shows a saved example instead.
export async function callClaude<T>(feature: Feature, payload: unknown): Promise<ClaudeOutcome<T>> {
  let r: Response;
  try {
    r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature, payload }) });
  } catch {
    return { kind: "demo", reason: "offline" };
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) return { kind: "error", status: r.status, message: body.error ?? "Something went wrong." };
  if (body.demo) return { kind: "demo", reason: body.reason };
  return { kind: "ai", data: (body.result ?? body) as T, cached: body.cached };
}

// Saved example responses shown in demo mode (web/public/data/demo/*.json).
export async function demoResponse<T>(name: string): Promise<T | null> {
  try {
    const r = await fetch(`/data/demo/${name}.json`);
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

// ---- Admin (signed-in only) ----

function csrfToken() {
  return document.cookie.split("; ").find((c) => c.startsWith("st_csrf="))?.slice("st_csrf=".length) ?? "";
}

export async function adminFetch<T>(path: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  const init: RequestInit = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken() }, body: JSON.stringify(body) };
  try {
    const r = await fetch(path, { credentials: "same-origin", ...init });
    const data = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, data: data as T } : { ok: false, status: r.status, message: data.error ?? `Error ${r.status}` };
  } catch {
    return { ok: false, status: 0, message: "Can't reach the server." };
  }
}
