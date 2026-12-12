import { store } from "./store.js";
import { hashId } from "./crypto.js";
import { clientIp, today, thisMonth } from "./http.js";
import type { Feature, Settings } from "./settings.js";

/*
  Usage accounting. We record COUNTS and TOKEN NUMBERS only, never what anyone typed or uploaded.
  - Per-visitor daily caps use a salted hash of the IP plus the date, so we can't tell who anyone is,
    and yesterday's hash can't be linked to today's.
  - Cost is estimated from the token counts Claude reports and the admin's price table.
*/

const DAY = 86400;

export async function underDailyCap(req: Request, feature: Feature, cap: number): Promise<boolean> {
  const key = `cap:${feature}:${today()}:${hashId(clientIp(req), today())}`;
  const used = (await store().get<number>(key)) ?? 0;
  return used < cap;
}

export async function countVisitorUse(req: Request, feature: Feature) {
  const key = `cap:${feature}:${today()}:${hashId(clientIp(req), today())}`;
  await store().incr(key, 2 * DAY);
}

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function estimateCost(settings: Settings, model: string, u: TokenUsage): number {
  const p = settings.prices[model];
  if (!p) return 0;
  return (
    (u.input_tokens * p.input +
      u.output_tokens * p.output +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  );
}

export async function recordUsage(settings: Settings, feature: Feature, model: string, u: TokenUsage) {
  const key = `usage:${today()}`;
  const s = store();
  const ttl = 120 * DAY;
  await Promise.all([
    s.hincr(key, `${feature}:calls`, 1, ttl),
    s.hincr(key, `${feature}:in`, u.input_tokens, ttl),
    s.hincr(key, `${feature}:out`, u.output_tokens, ttl),
    s.hincr(key, `${feature}:cache_read`, u.cache_read_input_tokens ?? 0, ttl),
    s.hincr(key, `${feature}:cache_write`, u.cache_creation_input_tokens ?? 0, ttl),
    s.hincr(key, `${feature}:usd`, estimateCost(settings, model, u), ttl),
    s.incrFloat(`spend:${thisMonth()}`, estimateCost(settings, model, u), 400 * DAY),
  ]);
}

export async function recordEvent(feature: Feature, field: "errors" | "demo" | "cache_hits") {
  await store().hincr(`usage:${today()}`, `${feature}:${field}`, 1, 120 * DAY);
}

export async function monthSpend(): Promise<number> {
  return (await store().get<number>(`spend:${thisMonth()}`)) ?? 0;
}

export async function usageLastDays(days: number) {
  const out: { day: string; values: Record<string, number> }[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(Date.now() - i * DAY * 1000).toISOString().slice(0, 10);
    const values = await store().hgetall(`usage:${day}`);
    if (values) out.push({ day, values });
  }
  return out;
}

// Admin audit log: what was done and when, plus a hashed IP. Never secrets.
export async function audit(req: Request, action: string) {
  await store().lpushCapped("audit", { at: new Date().toISOString(), action, ip: hashId(clientIp(req), "audit").slice(0, 10) }, 100);
}

export async function auditLog() {
  return store().lrange<{ at: string; action: string; ip: string }>("audit", 0, 99);
}
