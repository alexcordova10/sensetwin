import { z } from "zod";
import { store } from "./store.js";
import { isLegacy, seal, unseal, type Sealed } from "./crypto.js";

/*
  Admin-controlled settings, stored in the key-value store.
  The API key is stored separately (encrypted) and is NEVER part of the settings object that gets sent
  to the browser.
*/

export const FEATURES = ["floorplan", "profile", "assistant", "explain"] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_LABELS: Record<Feature, string> = {
  floorplan: "Floor Plan Reader",
  profile: "Personal Profile",
  assistant: "Planning Assistant",
  explain: "Explain This School",
};

// Models the admin can pick from. IDs verified against the Claude model list (Dec 2026).
export const MODEL_CHOICES = ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"] as const;

export const RECOMMENDED_MODELS: Record<Feature, (typeof MODEL_CHOICES)[number]> = {
  floorplan: "claude-sonnet-5-5",
  assistant: "claude-sonnet-5-5",
  profile: "claude-haiku-5-5",
  explain: "claude-haiku-5-5",
};

// USD per million tokens. Defaults are Anthropic's published first-party prices (checked Dec 2026);
// Haiku 5.5 is $0.10/$0.50 for prompts up to 100K tokens. Editable on the admin page.
export const DEFAULT_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

const perFeature = <T extends z.ZodTypeAny>(t: T) => z.object({ floorplan: t, profile: t, assistant: t, explain: t });
const price = z.object({ input: z.number().min(0), output: z.number().min(0), cacheRead: z.number().min(0), cacheWrite: z.number().min(0) });

export const SettingsSchema = z.object({
  features: perFeature(z.boolean()),
  models: perFeature(z.enum(MODEL_CHOICES)),
  dailyCaps: perFeature(z.number().int().min(0).max(10000)),
  maxTokens: perFeature(z.number().int().min(64).max(32000)),
  maxImageBytes: z.number().int().min(100_000).max(1_400_000),
  maxToolCallsPerTurn: z.number().int().min(1).max(25),
  monthlyBudgetUsd: z.number().min(0).max(100000),
  prices: z.record(z.string(), price),
  site: z.object({
    demoOverride: z.boolean(),
    bannerText: z.string().max(300),
    featuredStates: z.array(z.string().length(2)).max(10),
    dataVersion: z.string().max(200),
  }),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  features: { floorplan: true, profile: true, assistant: true, explain: true },
  models: { ...RECOMMENDED_MODELS },
  // floorplan counts tile requests: 12 = 3 plans read in 2x2 tiles (spec default: 3 floor-plan reads per day)
  dailyCaps: { floorplan: 12, assistant: 20, profile: 10, explain: 30 },
  // floorplan is per tile (2–4 tiles per plan).
  maxTokens: { floorplan: 4000, assistant: 4000, profile: 600, explain: 700 },
  maxImageBytes: 1_200_000, // per image; Vercel caps a whole request at 4.5 MB
  maxToolCallsPerTurn: 10,
  monthlyBudgetUsd: 20,
  prices: DEFAULT_PRICES,
  site: { demoOverride: false, bannerText: "", featuredStates: ["VA"], dataVersion: "" },
};

const SETTINGS_KEY = "settings:v1";
const APIKEY_KEY = "secret:anthropic";

export async function getSettings(): Promise<Settings> {
  const saved = await store().get<unknown>(SETTINGS_KEY);
  // Merge saved values over defaults so new settings added later get sensible values.
  const merged = deepMerge(DEFAULT_SETTINGS, saved ?? {});
  const parsed = SettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveSettings(next: Settings) {
  await store().set(SETTINGS_KEY, SettingsSchema.parse(next));
}

type StoredKey = { sealed: Sealed; last4: string; savedAt: string };

// Anthropic API keys start with "sk-ant-". We check the shape only; "Test connection" checks it really works.
export function looksLikeApiKey(k: string) {
  return /^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(k);
}

export async function saveApiKey(key: string) {
  const rec: StoredKey = { sealed: seal(key), last4: key.slice(-4), savedAt: new Date().toISOString() };
  await store().set(APIKEY_KEY, rec);
  return { last4: rec.last4, savedAt: rec.savedAt };
}

export async function removeApiKey() {
  await store().del(APIKEY_KEY);
}

// Safe summary for the admin page: whether a key exists, its last 4 characters and when it was saved.
export async function apiKeyStatus(): Promise<{ set: boolean; last4?: string; savedAt?: string }> {
  const rec = await store().get<StoredKey>(APIKEY_KEY);
  return rec ? { set: true, last4: rec.last4, savedAt: rec.savedAt } : { set: false };
}

// Server-only: the decrypted key, used to call Claude. Never put this in a response.
export async function readApiKey(): Promise<string | null> {
  const rec = await store().get<StoredKey>(APIKEY_KEY);
  if (!rec) return null;
  try {
    const key = unseal(rec.sealed);
    if (isLegacy(rec.sealed)) await store().set(APIKEY_KEY, { ...rec, sealed: seal(key) }); // old AES record -> post-quantum
    return key;
  } catch {
    return null;
  }
}

function deepMerge<T>(base: T, over: unknown): T {
  if (typeof base !== "object" || base === null || Array.isArray(base)) return (over ?? base) as T;
  if (typeof over !== "object" || over === null) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    out[k] = k in out ? deepMerge(out[k], v) : v;
  }
  return out as T;
}
