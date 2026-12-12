import { handle, json } from "./_lib/http";
import { clearedCookies, requireAdmin } from "./_lib/session";
import { audit } from "./_lib/usage";

export const POST = handle(async (req) => {
  await requireAdmin(req);
  await audit(req, "logout");
  const res = json({ ok: true });
  for (const c of clearedCookies()) res.headers.append("set-cookie", c);
  return res;
});
