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
    PUT  /api/admin-twin           -> { id, name, floor, file } save/replace
    POST /api/admin-twin {delete}  -> remove
*/

const CHUNK = 700_000; // characters per stored piece (the database limits single values to about 1 MB)
const MAX_FILE = 4_000_000; // Vercel request body limit is ~4.5 MB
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
  let sealedText = "";
  for (let i = 0; i < meta.chunks; i++) sealedText += (await store().get<string>(chunkKey(meta.id, i))) ?? "";
  const file = unseal(JSON.parse(sealedText) as Sealed);
  return new Response(file, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
});

export const PUT = handle(async (req) => {
  await requireAdmin(req);
  const body = (await readJson(req, MAX_FILE + 2000)) as { id?: unknown; name?: unknown; floor?: unknown; file?: unknown };
  const id = safeId(body.id);
  if (typeof body.file !== "string" || !body.file.startsWith("{")) throw new HttpError(400, "Missing building file.");
  const sealedText = JSON.stringify(seal(body.file));
  const old = await store().get<Meta>(metaKey(id));
  const chunks = Math.ceil(sealedText.length / CHUNK);
  for (let i = 0; i < chunks; i++) await store().set(chunkKey(id, i), sealedText.slice(i * CHUNK, (i + 1) * CHUNK));
  for (let i = chunks; i < (old?.chunks ?? 0); i++) await store().del(chunkKey(id, i));
  const meta: Meta = { id, name: String(body.name ?? "Building").slice(0, 120), floor: String(body.floor ?? "1").slice(0, 20), updatedAt: new Date().toISOString(), chunks };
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
