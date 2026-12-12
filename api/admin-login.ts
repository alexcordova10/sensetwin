import { z } from "zod";
import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { checkLockout, clearFailures, createSession, passwordMatches, recordFailure, sessionCookies } from "./_lib/session.js";
import { audit } from "./_lib/usage.js";

const Body = z.object({ password: z.string().min(1).max(200) });

export const POST = handle(async (req) => {
  await checkLockout(req);
  const body = Body.safeParse(await readJson(req, 2000));
  if (!body.success) throw new HttpError(400, "Enter the admin password.");
  if (!(await passwordMatches(body.data.password))) {
    const fails = await recordFailure(req);
    await audit(req, "login_failed");
    throw new HttpError(401, fails >= 5 ? "Too many attempts. Try again in 15 minutes." : "That password isn't right.");
  }
  await clearFailures(req);
  const { token, csrf } = await createSession();
  await audit(req, "login");
  const res = json({ ok: true });
  for (const c of sessionCookies(token, csrf)) res.headers.append("set-cookie", c);
  return res;
});
