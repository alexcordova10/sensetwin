import { Redis } from "@upstash/redis";

/*
  Tiny key-value store interface. In production it is Upstash Redis (added through the Vercel
  Marketplace). In tests and local development without Redis it is an in-memory map, which forgets
  everything when the process restarts.
*/
export interface Store {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  setIfMissing(key: string, value: string): Promise<boolean>;
  del(key: string): Promise<void>;
  incr(key: string, ttlSeconds?: number): Promise<number>;
  incrFloat(key: string, by: number, ttlSeconds?: number): Promise<number>;
  hincr(key: string, field: string, by: number, ttlSeconds?: number): Promise<void>;
  hgetall(key: string): Promise<Record<string, number> | null>;
  lpushCapped(key: string, value: unknown, max: number): Promise<void>;
  lrange<T = unknown>(key: string, start: number, stop: number): Promise<T[]>;
  keys(pattern: string): Promise<string[]>;
}

class RedisStore implements Store {
  constructor(private r: Redis) {}
  async get<T>(key: string) {
    return (await this.r.get<T>(key)) ?? null;
  }
  async setIfMissing(key: string, value: string) {
    return (await this.r.set(key, value, { nx: true })) === "OK";
  }
  async set(key: string, value: unknown, ttl?: number) {
    if (ttl) await this.r.set(key, value, { ex: ttl });
    else await this.r.set(key, value);
  }
  async del(key: string) {
    await this.r.del(key);
  }
  async incr(key: string, ttl?: number) {
    const n = await this.r.incr(key);
    if (ttl && n === 1) await this.r.expire(key, ttl);
    return n;
  }
  async incrFloat(key: string, by: number, ttl?: number) {
    const n = Number(await this.r.incrbyfloat(key, by));
    if (ttl) await this.r.expire(key, ttl);
    return n;
  }
  async hincr(key: string, field: string, by: number, ttl?: number) {
    await this.r.hincrbyfloat(key, field, by);
    if (ttl) await this.r.expire(key, ttl);
  }
  async hgetall(key: string) {
    const h = await this.r.hgetall<Record<string, string | number>>(key);
    if (!h) return null;
    return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, Number(v)]));
  }
  async lpushCapped(key: string, value: unknown, max: number) {
    await this.r.lpush(key, JSON.stringify(value));
    await this.r.ltrim(key, 0, max - 1);
  }
  async lrange<T>(key: string, start: number, stop: number) {
    const items = await this.r.lrange<string | T>(key, start, stop);
    return items.map((i) => (typeof i === "string" ? (JSON.parse(i) as T) : i));
  }
  async keys(pattern: string) {
    return this.r.keys(pattern);
  }
}

export class MemoryStore implements Store {
  async setIfMissing(key: string, value: string) {
    if (this.live(key)) return false;
    await this.set(key, value);
    return true;
  }
  private m = new Map<string, { v: unknown; exp?: number }>();
  private live(key: string) {
    const e = this.m.get(key);
    if (e?.exp && e.exp < Date.now()) {
      this.m.delete(key);
      return undefined;
    }
    return e;
  }
  private put(key: string, v: unknown, ttl?: number) {
    this.m.set(key, { v, exp: ttl ? Date.now() + ttl * 1000 : this.live(key)?.exp });
  }
  async get<T>(key: string) {
    const e = this.live(key);
    return e ? (structuredClone(e.v) as T) : null;
  }
  async set(key: string, value: unknown, ttl?: number) {
    this.m.set(key, { v: structuredClone(value), exp: ttl ? Date.now() + ttl * 1000 : undefined });
  }
  async del(key: string) {
    this.m.delete(key);
  }
  async incr(key: string, ttl?: number) {
    const n = Number(this.live(key)?.v ?? 0) + 1;
    this.put(key, n, n === 1 ? ttl : undefined);
    return n;
  }
  async incrFloat(key: string, by: number, ttl?: number) {
    const n = Number(this.live(key)?.v ?? 0) + by;
    this.put(key, n, ttl);
    return n;
  }
  async hincr(key: string, field: string, by: number, ttl?: number) {
    const h = (this.live(key)?.v as Record<string, number>) ?? {};
    h[field] = (h[field] ?? 0) + by;
    this.put(key, h, ttl);
  }
  async hgetall(key: string) {
    return (this.live(key)?.v as Record<string, number>) ?? null;
  }
  async lpushCapped(key: string, value: unknown, max: number) {
    const list = ((this.live(key)?.v as unknown[]) ?? []).slice();
    list.unshift(structuredClone(value));
    this.put(key, list.slice(0, max));
  }
  async lrange<T>(key: string, start: number, stop: number) {
    const list = (this.live(key)?.v as T[]) ?? [];
    return list.slice(start, stop < 0 ? undefined : stop + 1);
  }
  async keys(pattern: string) {
    const re = new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
    return [...this.m.keys()].filter((k) => re.test(k) && this.live(k));
  }
}

let current: Store | null = null;

// The Vercel–Upstash integration sets KV_REST_API_*; a direct Upstash setup sets UPSTASH_REDIS_REST_*.
export function hasPersistentStore() {
  return Boolean(
    (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) ||
      (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
  );
}

export function store(): Store {
  if (current) return current;
  if (hasPersistentStore()) {
    const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL!;
    const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN!;
    current = new RedisStore(new Redis({ url, token }));
  } else {
    current = new MemoryStore();
  }
  return current;
}

// Tests swap in a fresh in-memory store.
export function setStoreForTests(s: Store) {
  current = s;
}
