import { SignJWT, jwtVerify } from "jose";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies, HttpError, clientIp, today } from "./http.js";
import { store } from "./store.js";
import { hashId, isLegacy, seal, unseal, type Sealed } from "./crypto.js";
import { SESSION_COOKIE as ADMIN_COOKIE, CSRF_COOKIE as ADMIN_CSRF } from "./session.js";

/*
  Student/family accounts.
  - Email + password. The password is stored only as a bcrypt hash. The email is stored encrypted, and looked
    up by a salted one-way hash, so a database leak doesn't reveal who signed up.
  - A signed-in browser holds an HttpOnly session cookie (30 days) plus a readable CSRF cookie, the same
    protections as the admin sign-in.
  - Each account's personal data (profile, schedule, spots, sound readings, calibration) is one encrypted blob.
    Buildings (floor plans + twins) are saved separately, encrypted, readable only by their owner (twins.ts).
  - The team admin (signed in on /admin) also counts as an account with id "admin".
*/

export const USER_COOKIE = "st_user";
export const USER_CSRF = "st_ucsrf";
const DAYS = 30;
export const MAX_DATA_BYTES = 512_000;

export type Account = { id: string; email: string; role: "user" | "admin" };
type StoredUser = { id: string; email: Sealed; hash?: string; googleKey?: string; created: string };

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new HttpError(503, "Accounts aren't configured yet (SESSION_SECRET missing).");
  return new TextEncoder().encode(s);
}

export const normEmail = (e: string) => e.trim().toLowerCase();
const emailKey = (email: string) => `acct:email:${hashId(normEmail(email), "email")}`;
const userKey = (id: string) => `acct:user:${id}`;
export const dataKey = (id: string) => `acct:data:${id}`;

export async function createUser(email: string, password: string): Promise<Account> {
  if (await store().get(emailKey(email))) throw new HttpError(409, "There's already an account with that email. Sign in instead.");
  const id = randomUUID();
  const u: StoredUser = { id, email: seal(normEmail(email)), hash: await bcrypt.hash(password, 10), created: new Date().toISOString() };
  await store().set(userKey(id), u);
  await store().set(emailKey(email), id);
  return { id, email: normEmail(email), role: "user" };
}

// Google subjects are stable across email changes. Keep password identities independent.
export async function googleAccount(req: Request, sub: string, email: string, age13: boolean): Promise<Account> {
  const key = "acct:google:" + hashId(sub, "google");
  const db = store();
  let id = await db.get<string>(key);
  if (!id) {
    if (!age13) throw new HttpError(400, "New to Google sign-in? Choose Create account and confirm you're 13 or older.");
    await signupAllowed(req);
    const candidate = randomUUID();
    const user: StoredUser = { id: candidate, googleKey: key, email: seal(normEmail(email)), created: new Date().toISOString() };
    await db.set(userKey(candidate), user);
    if (await db.setIfMissing(key, candidate)) id = candidate;
    else {
      await db.del(userKey(candidate));
      id = await db.get<string>(key);
    }
  }
  const user = id && await db.get<StoredUser>(userKey(id));
  if (!user || user.googleKey !== key) throw new HttpError(409, "Please retry Google sign-in.");
  return { id: user.id, email: normEmail(email), role: "user" };
}

let DUMMY_HASH: string | undefined;
export async function verifyUser(email: string, password: string): Promise<Account | null> {
  const id = await store().get<string>(emailKey(email));
  // Compare against a dummy hash when the email is unknown, so timing doesn't reveal which emails exist.
  const u = id ? await store().get<StoredUser>(userKey(id)) : null;
  const ok = await bcrypt.compare(password, u?.hash ?? (DUMMY_HASH ??= await bcrypt.hash("not-a-real-password", 10)));
  if (!u?.hash || !ok) return null;
  // Saved before the post-quantum switch: re-encrypt the email now that we have it.
  if (isLegacy(u.email)) await store().set(userKey(u.id), { ...u, email: seal(normEmail(email)) });
  return { id: u.id, email: normEmail(email), role: "user" };
}

export async function deleteUser(id: string) {
  const u = await store().get<StoredUser>(userKey(id));
  if (u?.googleKey) await store().del(u.googleKey);
  else if (u) await store().del(emailKey(unseal(u.email)));
  await store().del(userKey(id));
  await store().del(dataKey(id));
}

export async function createUserSession(a: Account) {
  const csrf = randomBytes(24).toString("base64url");
  const token = await new SignJWT({ role: "user", sub: a.id, email: a.email, csrf })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${DAYS}d`)
    .sign(secret());
  const age = DAYS * 86400;
  return [
    `${USER_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`,
    `${USER_CSRF}=${csrf}; Path=/; Secure; SameSite=Lax; Max-Age=${age}`,
  ];
}

export function clearedUserCookies() {
  return [`${USER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`, `${USER_CSRF}=; Path=/; Secure; SameSite=Lax; Max-Age=0`];
}

// Who is signed in (or null). For changes (non-GET), the CSRF header must match that session's token.
export async function currentAccount(req: Request): Promise<Account | null> {
  const c = cookies(req);
  const check = (claim: unknown, cookieName: string) => {
    if (req.method === "GET") return;
    const h = req.headers.get("x-csrf-token");
    if (!h || h !== c[cookieName] || h !== claim) throw new HttpError(403, "Security check failed. Reload the page.");
  };
  if (c[ADMIN_COOKIE]) {
    try {
      const { payload } = await jwtVerify(c[ADMIN_COOKIE], secret(), { algorithms: ["HS256"] });
      if (payload.role === "admin") {
        check(payload.csrf, ADMIN_CSRF);
        return { id: "admin", email: "team admin", role: "admin" };
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
  }
  if (c[USER_COOKIE]) {
    try {
      const { payload } = await jwtVerify(c[USER_COOKIE], secret(), { algorithms: ["HS256"] });
      if (payload.role === "user" && typeof payload.sub === "string") {
        if (!(await store().get(userKey(payload.sub)))) return null; // account was deleted
        check(payload.csrf, USER_CSRF);
        return { id: payload.sub, email: String(payload.email), role: "user" };
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
  }
  return null;
}

export async function requireAccount(req: Request): Promise<Account> {
  const a = await currentAccount(req);
  if (!a) throw new HttpError(401, "Please sign in.");
  return a;
}

// Abuse limits: 10 new accounts per network per day; 8 wrong passwords per network per 15 minutes.
export async function signupAllowed(req: Request) {
  const n = await store().incr(`acct:signup:${hashId(clientIp(req), "signup")}:${today()}`, 86400);
  if (n > Number(process.env.SIGNUP_DAILY_LIMIT ?? 10)) throw new HttpError(429, "Too many new accounts from this network today. Try again tomorrow.");
}
const failKey = (req: Request) => `acct:fail:${hashId(clientIp(req), "user-login")}`;
export async function loginAllowed(req: Request) {
  if (((await store().get<number>(failKey(req))) ?? 0) >= 8) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
}
export const loginFailed = (req: Request) => store().incr(failKey(req), 15 * 60);
export const loginSucceeded = (req: Request) => store().del(failKey(req));

export async function readData(id: string): Promise<unknown> {
  const s = await store().get<Sealed>(dataKey(id));
  if (!s) return null;
  const text = unseal(s);
  if (isLegacy(s)) await store().set(dataKey(id), seal(text)); // old AES record -> post-quantum
  return JSON.parse(text);
}
export async function writeData(id: string, data: unknown) {
  const text = JSON.stringify(data);
  if (text.length > MAX_DATA_BYTES) throw new HttpError(413, "Your saved data is too large.");
  await store().set(dataKey(id), seal(text));
}
