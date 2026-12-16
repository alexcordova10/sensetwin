import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { requireAccount, type Account } from "./_lib/accounts.js";
import { store } from "./_lib/store.js";
import { isLegacy, seal, unseal, type Sealed } from "./_lib/crypto.js";
import { audit } from "./_lib/usage.js";

/*
  Your buildings (floor plans + twins), saved to YOUR account so they open on any device where you sign in.
  - Only the signed-in owner can read or write them; nobody else, ever. They're never shown to other users,
    never logged, never committed to git.
  - Each piece is encrypted (post-quantum: ML-KEM-768 + ChaCha20-Poly1305, see _lib/crypto.ts) before storage. Files are several MB, so they're uploaded in ~0.5 MB
    pieces (the database limits one value to about 1 MB).
  - Limits keep the shared database from filling up: 8 floors and 40 MB per account (the team admin: 30 floors).
    GET  /api/twins           -> list [{ id, name, floor, updatedAt }]
    GET  /api/twins?id=...    -> the building file (same JSON as "Download file")
    PUT  /api/twins           -> { id, name, floor, part, parts, data } one piece per request
    POST /api/twins {delete}  -> remove one building
*/

const MAX_PART = 520_000;
const MAX_PARTS = 40;
type Meta = { id: string; name: string; floor: string; updatedAt: string; chunks: number; bytes?: number };
// The team admin's TJHSST buildings keep their original keys.
const prefix = (a: Account) => (a.role === "admin" ? "admintwin" : `acct:twin:${a.id}`);
const listKey = (a: Account) => `${prefix(a)}:list`;
const metaKey = (a: Account, id: string) => `${prefix(a)}:meta:${id}`;
const chunkKey = (a: Account, id: string, i: number) => `${prefix(a)}:chunk:${id}:${i}`;
const limits = (a: Account) => (a.role === "admin" ? { floors: 30, bytes: 200_000_000 } : { floors: 8, bytes: 40_000_000 });
const safeId = (id: unknown) => {
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new HttpError(400, "Bad building id.");
  return id;
};
const list = async (a: Account): Promise<Meta[]> => (await store().get<Meta[]>(listKey(a))) ?? [];

export const GET = handle(async (req) => {
  const a = await requireAccount(req);
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return json({ twins: (await list(a)).map(({ chunks: _c, bytes: _b, ...m }) => m) });
  const meta = await store().get<Meta>(metaKey(a, safeId(id)));
  if (!meta) throw new HttpError(404, "Not found.");
  let file = "";
  for (let i = 0; i < meta.chunks; i++) {
    const piece = await store().get<Sealed>(chunkKey(a, meta.id, i));
    if (!piece) throw new HttpError(500, "This building's saved file is incomplete. Save it again.");
    const text = unseal(piece);
    if (isLegacy(piece)) await store().set(chunkKey(a, meta.id, i), seal(text)); // old AES piece -> post-quantum
    file += text;
  }
  return new Response(file, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
});

export const PUT = handle(async (req) => {
  const a = await requireAccount(req);
  const body = (await readJson(req, MAX_PART + 2000)) as { id?: unknown; name?: unknown; floor?: unknown; part?: unknown; parts?: unknown; data?: unknown };
  const id = safeId(body.id);
  const part = Number(body.part), parts = Number(body.parts);
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS || !Number.isInteger(part) || part < 0 || part >= parts) throw new HttpError(400, "Bad piece number.");
  if (typeof body.data !== "string" || body.data.length > MAX_PART || (part === 0 && !body.data.startsWith("{"))) throw new HttpError(400, "Missing building data.");
  if (part === 0) {
    // check limits before storing anything for a new/replaced building
    const others = (await list(a)).filter((m) => m.id !== id), lim = limits(a);
    if (others.length >= lim.floors) throw new HttpError(413, `Your account can save up to ${lim.floors} floors. Delete one you don't need first.`);
    if (others.reduce((s, m) => s + (m.bytes ?? 4_000_000), 0) + parts * MAX_PART > lim.bytes) throw new HttpError(413, "Your account's building storage is full. Delete a floor you don't need first.");
  }
  await store().set(chunkKey(a, id, part), seal(body.data));
  if (part < parts - 1) return json({ ok: true, received: part });
  const old = await store().get<Meta>(metaKey(a, id));
  for (let i = parts; i < (old?.chunks ?? 0); i++) await store().del(chunkKey(a, id, i));
  const meta: Meta = { id, name: String(body.name ?? "Building").slice(0, 120), floor: String(body.floor ?? "1").slice(0, 20), updatedAt: new Date().toISOString(), chunks: parts, bytes: (parts - 1) * 500_000 + body.data.length };
  await store().set(metaKey(a, id), meta);
  await store().set(listKey(a), [...(await list(a)).filter((m) => m.id !== id), meta]);
  if (a.role === "admin") await audit(req, "admin_twin_saved");
  return json({ ok: true, updatedAt: meta.updatedAt });
});

export const POST = handle(async (req) => {
  const a = await requireAccount(req);
  const body = (await readJson(req, 500)) as { action?: string; id?: unknown };
  if (body.action !== "delete") throw new HttpError(400, "Unknown action.");
  await deleteBuilding(a, safeId(body.id));
  return json({ ok: true });
});

export async function deleteBuilding(a: Account, id: string) {
  const meta = await store().get<Meta>(metaKey(a, id));
  for (let i = 0; i < (meta?.chunks ?? 0); i++) await store().del(chunkKey(a, id, i));
  await store().del(metaKey(a, id));
  await store().set(listKey(a), (await list(a)).filter((m) => m.id !== id));
}

export async function deleteAllBuildings(a: Account) {
  for (const m of await list(a)) await deleteBuilding(a, m.id);
  await store().del(listKey(a));
}
