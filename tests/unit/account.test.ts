import { beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { MemoryStore, setStoreForTests, store } from "../../api/_lib/store";
import { GET, PUT, POST } from "../../api/account";
import { GET as twinGet, PUT as twinPut, POST as twinPost } from "../../api/twins";
import { POST as adminLogin } from "../../api/admin-login";

process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.SESSION_SECRET = randomBytes(32).toString("hex");
process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync("admin password here", 4);

type Jar = { cookie: string; csrf: string };
const req = (method: string, body?: unknown, jar?: Partial<Jar>, ip = "198.51.100.4", path = "/api/account") => {
  const h = new Headers({ "x-forwarded-for": ip });
  if (body !== undefined) h.set("content-type", "application/json");
  if (jar?.cookie) h.set("cookie", jar.cookie);
  if (jar?.csrf) h.set("x-csrf-token", jar.csrf);
  return new Request(`https://example.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
};
const jarFrom = (res: Response, csrfName = "st_ucsrf"): Jar => {
  const set = res.headers.getSetCookie();
  return { cookie: set.map((c) => c.split(";")[0]).join("; "), csrf: set.find((c) => c.startsWith(csrfName + "="))!.split(";")[0].split("=")[1] };
};
const signup = (email = "student@example.com", password = "a long password 1", ip?: string) => POST(req("POST", { action: "signup", email, password, age13: true }, undefined, ip));

beforeEach(() => setStoreForTests(new MemoryStore()));

describe("accounts", () => {
  it("sign up -> signed in, secure cookies, data starts empty", async () => {
    const res = await signup();
    expect(res.status).toBe(200);
    const set = res.headers.getSetCookie().join("\n");
    expect(set).toMatch(/st_user=.*HttpOnly; Secure/);
    const me = await (await GET(req("GET", undefined, jarFrom(res)))).json();
    expect(me.account.email).toBe("student@example.com");
    expect(me.data).toBeNull();
  });
  it("requires 13+, a valid email and a 10+ character password", async () => {
    expect((await POST(req("POST", { action: "signup", email: "a@b.co", password: "a long password 1", age13: false }))).status).toBe(400);
    expect((await POST(req("POST", { action: "signup", email: "nope", password: "a long password 1", age13: true }))).status).toBe(400);
    expect((await POST(req("POST", { action: "signup", email: "a@b.co", password: "short", age13: true }))).status).toBe(400);
  });
  it("no duplicate accounts; email is case-insensitive", async () => {
    await signup("Student@Example.com");
    expect((await signup("student@example.com")).status).toBe(409);
  });
  it("stores the password only as a hash and the email only encrypted", async () => {
    await signup("secret.person@example.com", "my very secret pw");
    const dump = JSON.stringify(await Promise.all((await store().keys("*")).map(async (k) => [k, await store().get(k)])));
    expect(dump).not.toContain("my very secret pw");
    expect(dump).not.toContain("secret.person");
  });
  it("saves data encrypted, reads it back after signing in again", async () => {
    const jar = jarFrom(await signup());
    const data = { profile: { weights: { noise: 0.9, echo: 0.5, crowding: 0.2 } }, schedule: { preset: "tjhsst" } };
    expect((await PUT(req("PUT", { data }, jar))).status).toBe(200);
    expect(JSON.stringify(await Promise.all((await store().keys("acct:data:*")).map((k) => store().get(k))))).not.toContain("tjhsst");
    const again = await POST(req("POST", { action: "signin", email: "student@example.com", password: "a long password 1" }));
    expect((await again.json()).data).toEqual(data);
  });
  it("rejects saves without the CSRF token and without a session", async () => {
    const jar = jarFrom(await signup());
    expect((await PUT(req("PUT", { data: {} }, { cookie: jar.cookie }))).status).toBe(403);
    expect((await PUT(req("PUT", { data: {} }))).status).toBe(401);
  });
  it("wrong password is refused, and 8 failures lock the network out", async () => {
    await signup();
    for (let i = 0; i < 8; i++) expect((await POST(req("POST", { action: "signin", email: "student@example.com", password: "wrong" }))).status).toBe(401);
    expect((await POST(req("POST", { action: "signin", email: "student@example.com", password: "a long password 1" }))).status).toBe(429);
  });
  it("limits new accounts per network per day", async () => {
    for (let i = 0; i < 10; i++) expect((await signup(`s${i}@example.com`, "a long password 1", "192.0.2.9")).status).toBe(200);
    expect((await signup("s11@example.com", "a long password 1", "192.0.2.9")).status).toBe(429);
  });
  it("delete removes the account and its data", async () => {
    const jar = jarFrom(await signup());
    await PUT(req("PUT", { data: { x: 1 } }, jar));
    expect((await POST(req("POST", { action: "delete" }, jar))).status).toBe(200);
    expect(await store().keys("acct:data:*")).toHaveLength(0);
    expect((await (await GET(req("GET", undefined, jar))).json()).account).toBeNull();
    expect((await POST(req("POST", { action: "signin", email: "student@example.com", password: "a long password 1" }))).status).toBe(401);
  });
});

describe("team admin account + demo buildings", () => {
  const adminJar = async () => jarFrom(await adminLogin(req("POST", { password: "admin password here" }, undefined, undefined, "/api/admin-login")), "st_csrf");
  it("the admin session counts as the 'admin' account", async () => {
    const me = await (await GET(req("GET", undefined, await adminJar()))).json();
    expect(me.account).toEqual({ id: "admin", email: "team admin", role: "admin" });
  });
  it("stores a large building encrypted in chunks; only the admin can read it", async () => {
    const jar = await adminJar();
    const file = JSON.stringify({ version: 1, plan: "x".repeat(1_500_000) });
    const size = 500_000, parts = Math.ceil(file.length / size);
    for (let i = 0; i < parts; i++)
      expect((await twinPut(req("PUT", { id: "tj-floor-1", name: "TJHSST", floor: "1", part: i, parts, data: file.slice(i * size, (i + 1) * size) }, jar, undefined, "/api/twins"))).status).toBe(200);
    // a piece that's too big is refused
    expect((await twinPut(req("PUT", { id: "x", part: 0, parts: 1, data: "{" + "y".repeat(600_000) }, jar, undefined, "/api/twins"))).status).toBe(413);
    expect((await store().keys("admintwin:chunk:*")).length).toBeGreaterThan(1);
    expect(JSON.stringify(await store().get("admintwin:chunk:tj-floor-1:0"))).not.toContain("xxxxxxxx");
    expect(await (await twinGet(req("GET", undefined, jar, undefined, "/api/twins?id=tj-floor-1"))).text()).toBe(file);
    // another account can't read it (each account only sees its own buildings)
    const student = jarFrom(await signup());
    expect((await twinGet(req("GET", undefined, student, undefined, "/api/twins?id=tj-floor-1"))).status).toBe(404);
    expect((await twinGet(req("GET", undefined, undefined, undefined, "/api/twins"))).status).toBe(401);
    expect((await twinPost(req("POST", { action: "delete", id: "tj-floor-1" }, jar, undefined, "/api/twins"))).status).toBe(200);
    expect(await store().keys("admintwin:chunk:*")).toHaveLength(0);
  });
});

describe("buildings saved to a student account", () => {
  const up = async (jar: Jar, id: string, file: string) => {
    const size = 500_000, parts = Math.ceil(file.length / size);
    let last: Response | undefined;
    for (let i = 0; i < parts; i++) last = await twinPut(req("PUT", { id, name: "My school", floor: id.slice(-1), part: i, parts, data: file.slice(i * size, (i + 1) * size) }, jar, undefined, "/api/twins"));
    return last!;
  };
  it("saves, lists and reads back only for the owner; other accounts see nothing", async () => {
    const a = jarFrom(await signup("a@example.com")), b = jarFrom(await signup("b@example.com"));
    const file = JSON.stringify({ version: 1, plan: "z".repeat(900_000) });
    expect((await up(a, "school-floor-1", file)).status).toBe(200);
    expect((await (await twinGet(req("GET", undefined, a, undefined, "/api/twins"))).json()).twins).toHaveLength(1);
    expect(await (await twinGet(req("GET", undefined, a, undefined, "/api/twins?id=school-floor-1"))).text()).toBe(file);
    expect((await (await twinGet(req("GET", undefined, b, undefined, "/api/twins"))).json()).twins).toHaveLength(0);
    expect((await twinGet(req("GET", undefined, b, undefined, "/api/twins?id=school-floor-1"))).status).toBe(404);
  });
  it("limits floors per account, and deleting the account deletes its buildings", async () => {
    const a = jarFrom(await signup("c@example.com"));
    for (let i = 1; i <= 8; i++) expect((await up(a, `f-${i}`, '{"x":1}')).status).toBe(200);
    expect((await up(a, "f-9", '{"x":1}')).status).toBe(413);
    expect((await up(a, "f-1", '{"x":2}')).status).toBe(200); // replacing an existing floor is fine
    await POST(req("POST", { action: "delete" }, a));
    expect(await store().keys("acct:twin:*")).toHaveLength(0);
  });
});

describe("Continue with Google", async () => {
  const { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } = await import("jose");
  const { setGoogleKeysForTests } = await import("../../api/_lib/accounts");
  const google = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  setGoogleKeysForTests(createLocalJWKSet({ keys: [{ ...(await exportJWK(google.publicKey)), kid: "g1", alg: "RS256" }] }));
  process.env.VITE_GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
  const token = (claims: Record<string, unknown> = {}, key = google.privateKey, aud = process.env.VITE_GOOGLE_CLIENT_ID!) =>
    new SignJWT({ email: "kid@example.com", email_verified: true, ...claims }).setProtectedHeader({ alg: "RS256", kid: "g1" })
      .setIssuer("https://accounts.google.com").setAudience(aud).setIssuedAt().setExpirationTime("10m").sign(key);
  const g = (credential: string, age13?: boolean, ip?: string) => POST(req("POST", { action: "google", credential, age13 }, undefined, ip));

  it("a new Google user confirms 13+ first, then gets an account and a session", async () => {
    const t = await token();
    const first = await (await g(t)).json();
    expect(first).toEqual({ needAge: true, email: "kid@example.com" });
    const res = await g(t, true);
    expect(res.status).toBe(200);
    expect((await res.clone().json()).created).toBe(true);
    const me = await (await GET(req("GET", undefined, jarFrom(res)))).json();
    expect(me.account.email).toBe("kid@example.com");
    // next time: straight in, same account, no age question
    const again = await (await g(await token(), undefined)).json();
    expect(again.account.id).toBe(me.account.id);
  });
  it("the same email as a password account signs into that account", async () => {
    const pw = await (await signup("kid@example.com")).json();
    const r = await (await g(await token())).json();
    expect(r.account.id).toBe(pw.account.id);
    expect(r.created).toBe(false);
  });
  it("a Google-only account can't be signed into with any password", async () => {
    await g(await token(), true);
    const res = await POST(req("POST", { action: "signin", email: "kid@example.com", password: "" + "anything at all" }));
    expect(res.status).toBe(401);
  });
  it("rejects forged, wrong-app and unverified-email tokens", async () => {
    expect((await g(await token({}, other.privateKey), true)).status).toBe(401);
    expect((await g(await token({}, google.privateKey, "someone-elses-app"), true)).status).toBe(401);
    expect((await g(await token({ email_verified: false }), true)).status).toBe(401);
    expect((await g("not.a.token.at-all-xxxxxxxxxxxx", true)).status).toBe(401);
  });
});
