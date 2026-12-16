import { z } from "zod";
import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { deleteAllBuildings } from "./twins.js";
import {
  MAX_DATA_BYTES, clearedUserCookies, createUser, createUserSession, currentAccount, deleteUser, googleUser, loginAllowed, loginFailed,
  loginSucceeded, readData, requireAccount, signupAllowed, verifyGoogle, verifyUser, writeData,
} from "./_lib/accounts.js";

/*
  One endpoint for accounts (keeps us under Vercel's function limit):
    GET  /api/account          -> { account, data } for the signed-in person (account: null if signed out)
    PUT  /api/account          -> save this person's data (encrypted)
    POST /api/account {action} -> signup | signin | google | signout | delete
      google {credential, age13?}: Google's ID token -> signed in ({ needAge: true } first if it'd be a new account)
*/

const Creds = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) });
const Signup = Creds.extend({ password: z.string().min(10, "Use at least 10 characters.").max(200), age13: z.literal(true) });

export const GET = handle(async (req) => {
  const account = await currentAccount(req);
  return json({ account, data: account ? await readData(account.id) : null });
});

export const PUT = handle(async (req) => {
  const a = await requireAccount(req);
  const body = (await readJson(req, MAX_DATA_BYTES + 1000)) as { data?: unknown };
  if (!body || typeof body !== "object" || !("data" in body)) throw new HttpError(400, "Nothing to save.");
  await writeData(a.id, body.data);
  return json({ ok: true });
});

export const POST = handle(async (req) => {
  const body = (await readJson(req, 4000)) as { action?: string };
  switch (body?.action) {
    case "signup": {
      const p = Signup.safeParse(body);
      if (!p.success) {
        const issue = p.error.issues[0];
        const msg = issue.path[0] === "age13" ? "You need to be 13 or older to create an account." : issue.path[0] === "email" ? "Enter a valid email." : issue.message;
        throw new HttpError(400, msg);
      }
      await signupAllowed(req);
      const a = await createUser(p.data.email, p.data.password);
      const res = json({ account: a, data: null });
      for (const c of await createUserSession(a)) res.headers.append("set-cookie", c);
      return res;
    }
    case "signin": {
      await loginAllowed(req);
      const p = Creds.safeParse(body);
      if (!p.success) throw new HttpError(400, "Enter your email and password.");
      const a = await verifyUser(p.data.email, p.data.password);
      if (!a) {
        await loginFailed(req);
        throw new HttpError(401, "That email and password don't match an account.");
      }
      await loginSucceeded(req);
      const res = json({ account: a, data: await readData(a.id) });
      for (const c of await createUserSession(a)) res.headers.append("set-cookie", c);
      return res;
    }
    case "google": {
      await loginAllowed(req);
      const p = z.object({ credential: z.string().min(20).max(3000), age13: z.boolean().optional() }).safeParse(body);
      if (!p.success) throw new HttpError(400, "Google sign-in didn't go through. Try again.");
      let email: string;
      try {
        email = await verifyGoogle(p.data.credential);
      } catch (e) {
        await loginFailed(req);
        throw e;
      }
      const r = await googleUser(email, p.data.age13 === true, () => signupAllowed(req));
      if (r === "needAge") return json({ needAge: true, email });
      await loginSucceeded(req);
      const res = json({ account: r.account, created: r.created, data: r.created ? null : await readData(r.account.id) });
      for (const c of await createUserSession(r.account)) res.headers.append("set-cookie", c);
      return res;
    }
    case "signout": {
      const res = json({ ok: true });
      for (const c of clearedUserCookies()) res.headers.append("set-cookie", c);
      return res;
    }
    case "delete": {
      const a = await requireAccount(req);
      if (a.role === "admin") throw new HttpError(400, "The team admin account can't be deleted here.");
      await deleteAllBuildings(a);
      await deleteUser(a.id);
      const res = json({ ok: true });
      for (const c of clearedUserCookies()) res.headers.append("set-cookie", c);
      return res;
    }
  }
  throw new HttpError(400, "Unknown action.");
});
