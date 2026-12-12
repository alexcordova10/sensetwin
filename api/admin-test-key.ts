import Anthropic from "@anthropic-ai/sdk";
import { handle, json } from "./_lib/http.js";
import { requireAdmin } from "./_lib/session.js";
import { getSettings, readApiKey } from "./_lib/settings.js";
import { audit, recordUsage } from "./_lib/usage.js";
import { thinkingFor } from "./_lib/features.js";

// "Test connection": one tiny Haiku call. Reports OK or a plain error, never echoes the key.
export const POST = handle(async (req) => {
  await requireAdmin(req);
  const key = await readApiKey();
  if (!key) return json({ ok: false, message: "No key saved yet." });
  const client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: 20_000 });
  try {
    const msg = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 16,
      ...thinkingFor("claude-haiku-5-5", "low"),
      messages: [{ role: "user", content: "Reply with the word OK." }],
    });
    await recordUsage(await getSettings(), "explain", "claude-haiku-5-5", msg.usage);
    await audit(req, "api_key_tested_ok");
    return json({ ok: true, message: `Connected. Claude replied using ${msg.model}.` });
  } catch (e) {
    await audit(req, "api_key_test_failed");
    let message = "Couldn't reach Claude. Try again in a minute.";
    if (e instanceof Anthropic.AuthenticationError) message = "Anthropic rejected this key. Check it in the Anthropic Console.";
    else if (e instanceof Anthropic.PermissionDeniedError) message = "This key isn't allowed to use that model.";
    else if (e instanceof Anthropic.RateLimitError) message = "Rate limited or out of credit. Check billing in the Anthropic Console.";
    else if (e instanceof Anthropic.APIError) message = `Claude API error (status ${e.status}).`;
    return json({ ok: false, message });
  }
});
