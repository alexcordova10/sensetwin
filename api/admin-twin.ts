import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { requireAdmin } from "./_lib/session.js";
import { store } from "./_lib/store.js";
import { seal, unseal, type Sealed } from "./_lib/crypto.js";
import { audit } from "./_lib/usage.js";

/*
  The team's demo buildings (TJHSST), saved to the admin account so the demo works on any device.
  ONLY the signed-in admin can read or write them. They are encrypted (AES-256-GCM) before storage, split into
  chunks small enough for the database, and never shown to other users, logged, or committed to git.
    GET  /api/admin-twin           -> list [{ id, name, floor, updatedAt }]
    GET  /api/admin-twin?id=...    -> the twin file (same JSON as "Download my building")
    PUT  /api/admin-twin           -> { id, name, floor, part, parts, data } save/replace, one piece per request
                                      (building files are several MB; each piece is encrypted on its own)
    POST /api/admin-twin {delete}  -> remove
*/

const MAX_PART = 520_000; // characters per piece: encrypted + base64 it stays under the database's ~1 MB value limit
const MAX_PARTS = 40; // up to ~20 MB per building
type Meta = { id: string; name: string; floor: string; updatedAt: string; chunks: number };
const listKey = "admintwin:list";
const metaKey = (id: string) => `admintwin:meta:${id}`;
const chunkKey = (id: string, i: number) => `admintwin:chunk:${id}:${i}`;
const safeId = (id: unknown) => {
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new HttpError(400, "Bad building id.");
  return id;
};

async function list(): Promise<Meta[]> {
  return (await store().get<Meta[]>(listKey)) ?? [];
}

export const GET = handle(async (req) => {
  await requireAdmin(req);
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return json({ twins: (await list()).map(({ chunks: _c, ...m }) => m) });
  const meta = await store().get<Meta>(metaKey(safeId(id)));
  if (!meta) throw new HttpError(404, "Not found.");
  let file = "";
  for (let i = 0; i < meta.chunks; i++) {
    const piece = await store().get<Sealed>(chunkKey(meta.id, i));
    if (!piece) throw new HttpError(500, "This building's saved file is incomplete. Save it again.");
    file += unseal(piece);
  }
  return new Response(file, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
});

export const PUT = handle(async (req) => {
  await requireAdmin(req);
  const body = (await readJson(req, MAX_PART + 2000)) as { id?: unknown; name?: unknown; floor?: unknown; part?: unknown; parts?: unknown; data?: unknown };
  const id = safeId(body.id);
  const part = Number(body.part), parts = Number(body.parts);
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS || !Number.isInteger(part) || part < 0 || part >= parts) throw new HttpError(400, "Bad piece number.");
  if (typeof body.data !== "string" || body.data.length > MAX_PART || (part === 0 && !body.data.startsWith("{"))) throw new HttpError(400, "Missing building data.");
  await store().set(chunkKey(id, part), seal(body.data));
  if (part < parts - 1) return json({ ok: true, received: part });
  // last piece: publish the new version (pieces from an older, longer version are removed)
  const old = await store().get<Meta>(metaKey(id));
  for (let i = parts; i < (old?.chunks ?? 0); i++) await store().del(chunkKey(id, i));
  const meta: Meta = { id, name: String(body.name ?? "Building").slice(0, 120), floor: String(body.floor ?? "1").slice(0, 20), updatedAt: new Date().toISOString(), chunks: parts };
  await store().set(metaKey(id), meta);
  await store().set(listKey, [...(await list()).filter((m) => m.id !== id), meta]);
  await audit(req, "admin_twin_saved");
  return json({ ok: true });
});

export const POST = handle(async (req) => {
  await requireAdmin(req);
  const body = (await readJson(req, 500)) as { action?: string; id?: unknown };
  if (body.action !== "delete") throw new HttpError(400, "Unknown action.");
  const id = safeId(body.id);
  const meta = await store().get<Meta>(metaKey(id));
  for (let i = 0; i < (meta?.chunks ?? 0); i++) await store().del(chunkKey(id, i));
  await store().del(metaKey(id));
  await store().set(listKey, (await list()).filter((m) => m.id !== id));
  await audit(req, "admin_twin_deleted");
  return json({ ok: true });
});
