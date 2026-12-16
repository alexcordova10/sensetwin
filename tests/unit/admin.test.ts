import { beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { MemoryStore, setStoreForTests } from "../../api/_lib/store";
import { seal, unseal } from "../../api/_lib/crypto";
import { POST as login } from "../../api/admin-login";
import { POST as logout } from "../../api/admin-logout";
import { GET as getSettings, POST as postSettings } from "../../api/admin-settings";
import { GET as usage } from "../../api/admin-usage";
import { GET as publicConfig } from "../../api/public-config";
import { POST as claude } from "../../api/claude";

const PASSWORD = "correct horse battery staple";
const FAKE_KEY = "sk-ant-api03-" + "x".repeat(40) + "WXYZ";

process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.SESSION_SECRET = randomBytes(32).toString("hex");
process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

const req = (path: string, init: RequestInit & { ip?: string; cookie?: string; csrf?: string } = {}) => {
  const headers = new Headers(init.headers);
  headers.set("x-forwarded-for", init.ip ?? "203.0.113.7");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.csrf) headers.set("x-csrf-token", init.csrf);
  if (init.body) headers.set("content-type", "application/json");
  return new Request(`https://example.test${path}`, { ...init, headers });
};

// Sign in and return the cookie header + CSRF token a browser would hold.
async function signIn(ip?: string) {
  const res = await login(req("/api/admin-login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), ip }));
  expect(res.status).toBe(200);
  const set = res.headers.getSetCookie();
  const cookie = set.map((c) => c.split(";")[0]).join("; ");
  const csrf = set.find((c) => c.startsWith("st_csrf="))!.split(";")[0].slice("st_csrf=".length);
  return { cookie, csrf };
}

beforeEach(() => setStoreForTests(new MemoryStore()));

describe("encryption", () => {
  it("round-trips a secret", () => {
    expect(unseal(seal(FAKE_KEY))).toBe(FAKE_KEY);
  });
  it("uses a fresh one-time key each time", () => {
    expect(seal(FAKE_KEY).ct).not.toBe(seal(FAKE_KEY).ct);
  });
  it("refuses tampered ciphertext", () => {
    const s = seal(FAKE_KEY);
    const ct = Buffer.from(s.ct, "base64");
    ct[0] ^= 1;
    expect(() => unseal({ ...s, ct: ct.toString("base64") })).toThrow();
  });
});

describe("sessions", () => {
  it("rejects admin endpoints without a session", async () => {
    expect((await getSettings(req("/api/admin-settings"))).status).toBe(401);
  });
  it("accepts a valid session and sets secure cookies", async () => {
    const res = await login(req("/api/admin-login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) }));
    const session = res.headers.getSetCookie().find((c) => c.startsWith("st_admin="))!;
    expect(session).toMatch(/HttpOnly/);
    expect(session).toMatch(/Secure/);
    expect(session).toMatch(/SameSite=Strict/);
    const { cookie } = await signIn();
    expect((await getSettings(req("/api/admin-settings", { cookie }))).status).toBe(200);
  });
  it("rejects a tampered session token", async () => {
    const { cookie } = await signIn();
    const bad = cookie.replace(/st_admin=([^;]+)/, (_, t: string) => `st_admin=${t.slice(0, -2)}xx`);
    expect((await getSettings(req("/api/admin-settings", { cookie: bad }))).status).toBe(401);
  });
  it("requires the CSRF header for changes", async () => {
    const { cookie, csrf } = await signIn();
    const body = JSON.stringify({ action: "remove_key" });
    expect((await postSettings(req("/api/admin-settings", { method: "POST", body, cookie }))).status).toBe(403);
    expect((await postSettings(req("/api/admin-settings", { method: "POST", body, cookie, csrf: "wrong" }))).status).toBe(403);
    expect((await postSettings(req("/api/admin-settings", { method: "POST", body, cookie, csrf }))).status).toBe(200);
  });
  it("logout clears the cookies", async () => {
    const { cookie, csrf } = await signIn();
    const res = await logout(req("/api/admin-logout", { method: "POST", cookie, csrf }));
    expect(res.headers.getSetCookie().every((c) => c.includes("Max-Age=0"))).toBe(true);
  });
});

describe("lockout", () => {
  it("locks out after 5 wrong passwords, even for the right one", async () => {
    const ip = "198.51.100.9";
    for (let i = 0; i < 5; i++) {
      const r = await login(req("/api/admin-login", { method: "POST", body: JSON.stringify({ password: "nope" }), ip }));
      expect(r.status).toBe(401);
    }
    const r = await login(req("/api/admin-login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), ip }));
    expect(r.status).toBe(429);
    // A different network is not affected.
    await signIn("192.0.2.44");
  });
});

describe("API key is never returned", () => {
  it("only the last 4 characters ever leave the server", async () => {
    const { cookie, csrf } = await signIn();
    const saved = await postSettings(req("/api/admin-settings", { method: "POST", body: JSON.stringify({ action: "save_key", key: FAKE_KEY }), cookie, csrf }));
    const responses = [
      saved,
      await getSettings(req("/api/admin-settings", { cookie })),
      await usage(req("/api/admin-usage", { cookie })),
      await publicConfig(req("/api/public-config")),
    ];
    for (const r of responses) {
      const text = await r.text();
      expect(text).not.toContain(FAKE_KEY);
      expect(text).not.toContain(FAKE_KEY.slice(0, 30));
    }
    const snap = await (await getSettings(req("/api/admin-settings", { cookie }))).json();
    expect(snap.key).toMatchObject({ set: true, last4: "WXYZ" });
  });
  it("rejects things that aren't API keys", async () => {
    const { cookie, csrf } = await signIn();
    const r = await postSettings(req("/api/admin-settings", { method: "POST", body: JSON.stringify({ action: "save_key", key: "hello" }), cookie, csrf }));
    expect(r.status).toBe(400);
  });
  it("audit log records actions without secrets", async () => {
    const { cookie, csrf } = await signIn();
    await postSettings(req("/api/admin-settings", { method: "POST", body: JSON.stringify({ action: "save_key", key: FAKE_KEY }), cookie, csrf }));
    const log = (await (await usage(req("/api/admin-usage", { cookie }))).json()).audit;
    expect(log.map((e: { action: string }) => e.action)).toContain("api_key_saved");
    expect(JSON.stringify(log)).not.toContain("203.0.113.7");
  });
});

describe("Claude proxy", () => {
  const call = (body: unknown) => claude(req("/api/claude", { method: "POST", body: JSON.stringify(body) }));

  it("runs in demo mode when no key is saved", async () => {
    const r = await call({ feature: "profile", payload: { text: "Loud bells and echoey gyms are hard for me." } });
    expect(await r.json()).toEqual({ demo: true, reason: "no_key" });
  });
  it("refuses unknown features", async () => {
    expect((await call({ feature: "write_my_essay", payload: {} })).status).toBe(400);
  });
  it("refuses invalid payloads", async () => {
    expect((await call({ feature: "profile", payload: { text: "" } })).status).toBe(400);
  });
  it("refuses features the admin turned off", async () => {
    const { cookie, csrf } = await signIn();
    const snap = await (await getSettings(req("/api/admin-settings", { cookie }))).json();
    snap.settings.features.profile = false;
    await postSettings(req("/api/admin-settings", { method: "POST", body: JSON.stringify({ action: "update", settings: snap.settings }), cookie, csrf }));
    expect((await call({ feature: "profile", payload: { text: "Crowds are hard." } })).status).toBe(403);
    const pub = await (await publicConfig(req("/api/public-config"))).json();
    expect(pub.features.profile).toBe(false);
  });
  it("refuses oversized requests", async () => {
    const r = await call({ feature: "floorplan", payload: { ids: [1], images: [{ role: "plan", media_type: "image/png", data: "A".repeat(2_000_000) }] } });
    expect(r.status).toBe(413);
  });
});
