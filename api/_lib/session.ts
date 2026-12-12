import { SignJWT, jwtVerify } from "jose";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies, HttpError, clientIp } from "./http.js";
import { store } from "./store.js";
import { hashId } from "./crypto.js";

/*
  Admin sign-in.
  - The password is checked against a bcrypt hash kept in the ADMIN_PASSWORD_HASH environment variable
    (the password itself is never stored anywhere).
  - A successful sign-in gets a signed session cookie (a JWT) that the browser's JavaScript cannot read
    (HttpOnly), is only sent over HTTPS (Secure), and is never sent by other websites (SameSite=Strict).
  - CSRF protection ("double submit"): the session also contains a random token, which is copied into a
    readable cookie. Every change request must echo it in a header. Another website can't read our
    cookie, so it can't forge that header.
*/

export const SESSION_COOKIE = "st_admin";
export const CSRF_COOKIE = "st_csrf";
const SESSION_HOURS = 8;
const LOCKOUT_MAX = 5;
const LOCKOUT_SECONDS = 15 * 60;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new HttpError(503, "Admin is not configured yet (SESSION_SECRET missing).");
  return new TextEncoder().encode(s);
}

export async function createSession(): Promise<{ token: string; csrf: string }> {
  const csrf = randomBytes(24).toString("base64url");
  const token = await new SignJWT({ role: "admin", csrf })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret());
  return { token, csrf };
}

export function sessionCookies(token: string, csrf: string): string[] {
  const age = SESSION_HOURS * 3600;
  return [
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`,
    `${CSRF_COOKIE}=${csrf}; Path=/; Secure; SameSite=Strict; Max-Age=${age}`,
  ];
}

export function clearedCookies(): string[] {
  return [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
    `${CSRF_COOKIE}=; Path=/; Secure; SameSite=Strict; Max-Age=0`,
  ];
}

// Throws 401 unless the request carries a valid admin session; for changes (non-GET) also checks CSRF.
export async function requireAdmin(req: Request): Promise<void> {
  const c = cookies(req);
  const token = c[SESSION_COOKIE];
  if (!token) throw new HttpError(401, "Please sign in.");
  let csrfClaim: unknown;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.role !== "admin") throw new Error("bad role");
    csrfClaim = payload.csrf;
  } catch {
    throw new HttpError(401, "Your session has expired. Please sign in again.");
  }
  if (req.method !== "GET") {
    const header = req.headers.get("x-csrf-token");
    if (!header || header !== c[CSRF_COOKIE] || header !== csrfClaim) throw new HttpError(403, "Security check failed. Reload the page.");
  }
}

// Lockout: after 5 wrong passwords from one network, refuse sign-ins for 15 minutes.
function lockKey(req: Request) {
  return `lockout:${hashId(clientIp(req), "login")}`;
}

export async function checkLockout(req: Request) {
  const fails = (await store().get<number>(lockKey(req))) ?? 0;
  if (fails >= LOCKOUT_MAX) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
}

export async function recordFailure(req: Request) {
  return store().incr(lockKey(req), LOCKOUT_SECONDS);
}

export async function clearFailures(req: Request) {
  await store().del(lockKey(req));
}

export async function passwordMatches(password: string): Promise<boolean> {
  const hash = process.env.ADMIN_PASSWORD_HASH;
  if (!hash) throw new HttpError(503, "Admin is not configured yet (ADMIN_PASSWORD_HASH missing).");
  return bcrypt.compare(password, hash);
}
