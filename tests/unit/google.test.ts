import { beforeEach, expect, it, vi } from "vitest";
import { generateKeyPair, SignJWT } from "jose";
import { randomBytes } from "node:crypto";
import { MemoryStore, setStoreForTests } from "../../api/_lib/store";
import { POST } from "../../api/account";

vi.mock("jose", async (original) => ({
  ...await original<typeof import("jose")>(),
  createRemoteJWKSet: () => async () => pair.publicKey,
}));
const pair = await generateKeyPair("RS256");
const audience = "test.apps.googleusercontent.com";
const email = "student@example.com";
beforeEach(() => {
  setStoreForTests(new MemoryStore());
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.VITE_GOOGLE_CLIENT_ID = audience;
});

function post(body: object, headers: Record<string, string> = { "x-csrf-token": "" }) {
  return POST(new Request("https://example.test/api/account", {
    method: "POST", headers, body: JSON.stringify(body),
  }));
}

async function google(age13: boolean, overrides = {}) {
  const credential = await new SignJWT({ email, email_verified: true, sub: "123", aud: audience,
    iss: "https://accounts.google.com", ...overrides })
    .setProtectedHeader({ alg: "RS256" }).setIssuedAt().setExpirationTime("5m").sign(pair.privateKey);
  return post({ action: "google", credential, age13 });
}

it("rejects cross-site forms, invalid signatures, incorrect claims and underage signup", async () => {
  expect((await post({ action: "google" }, {})).status).toBe(403);
  expect((await post({ action: "google", credential: "bad", age13: true })).status).toBe(401);
  for (const bad of [{ aud: "another" }, { email_verified: false }, { iss: "other" }]) {
    expect((await google(true, bad)).status).toBe(401);
  }
  expect((await google(false)).status).toBe(400);
});

it("uses the Google subject, keeps password accounts separate and supports deletion", async () => {
  const creds = { email, password: "long test password" };
  const local = (await (await post({ action: "signup", ...creds, age13: true })).json()).account;
  const res = await google(true);
  const { account } = await res.json();
  expect(account.role).toBe("user");
  expect(account.id).not.toBe(local.id);
  expect((await (await google(false, { email: "changed@example.com" })).json()).account.id).toBe(account.id);
  const cookies = res.headers.getSetCookie().map(c => c.split(";")[0]);
  const csrf = cookies.find(c => c.startsWith("st_ucsrf="))!.split("=")[1];
  expect((await post({ action: "delete" }, { cookie: cookies.join("; "), "x-csrf-token": csrf })).status).toBe(200);
  expect((await google(false)).status).toBe(400);
  expect((await (await post({ action: "signin", ...creds })).json()).account.id).toBe(local.id);
});
