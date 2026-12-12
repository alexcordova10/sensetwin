import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { FEATURES, getSettings, readApiKey, type Feature } from "./_lib/settings.js";
import { buildRequest } from "./_lib/features.js";
import { countVisitorUse, monthSpend, recordEvent, recordUsage, underDailyCap } from "./_lib/usage.js";
import { store } from "./_lib/store.js";
import { sha256 } from "./_lib/crypto.js";

/*
  The Claude proxy: the ONLY place the API key is used.
  Browser sends {feature, payload}. We check the feature is on, the visitor is under today's cap and the
  month is under budget, then call Claude with the server's own prompt and schema.
  If there's no key, the budget is used up, or Claude errors, we answer {demo: true} and the browser shows
  a saved example response instead (demo mode). We log token counts only, never content.
*/

const Body = z.object({ feature: z.enum(FEATURES), payload: z.unknown() });
const EXPLAIN_TTL = 90 * 86400;

export const POST = handle(async (req) => {
  const body = Body.safeParse(await readJson(req, 4_400_000));
  if (!body.success) throw new HttpError(400, "Unknown feature.");
  const { feature, payload } = body.data;
  const settings = await getSettings();

  if (!settings.features[feature]) throw new HttpError(403, "This AI feature is turned off.", { disabled: true });

  // Validate input and build the request first, so bad requests never count against anyone's cap.
  const built = buildRequest(feature, payload, settings);

  const demo = (reason: string) => json({ demo: true, reason });
  if (settings.site.demoOverride) return demo("demo_mode");
  const key = await readApiKey();
  if (!key) return demo("no_key");
  if ((await monthSpend()) >= settings.monthlyBudgetUsd) return demo("budget_reached");

  if (built.newTurn && !(await underDailyCap(req, feature, settings.dailyCaps[feature]))) {
    throw new HttpError(429, "You've reached today's limit for this feature. It resets tomorrow.", { cap: true });
  }

  // "Explain this school" answers are shared by everyone, cached per school + variant + exact data.
  let cacheKey: string | null = null;
  if (feature === "explain") {
    const p = payload as { variant: string; school: { id: string | number } };
    cacheKey = `explain:${p.school.id}:${p.variant}:${sha256(JSON.stringify(p.school)).slice(0, 16)}`;
    const hit = await store().get<unknown>(cacheKey);
    if (hit) {
      await recordEvent(feature, "cache_hits");
      return json({ result: hit, cached: true, ai: true });
    }
  }

  const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 55_000 });
  try {
    if (built.newTurn) await countVisitorUse(req, feature);
    const out = await callWithValidation(client, feature, built, settings);
    if (cacheKey && out.result) await store().set(cacheKey, out.result, EXPLAIN_TTL);
    return json({ ...out, ai: true });
  } catch (e) {
    await recordEvent(feature, "errors");
    if (e instanceof HttpError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return demo("key_invalid");
    if (e instanceof Anthropic.RateLimitError) return demo("rate_limited");
    if (e instanceof Anthropic.APIError) return demo("ai_error");
    throw e;
  }
});

// Call Claude; for JSON features, parse + validate the answer and retry once if it's invalid.
async function callWithValidation(client: Anthropic, feature: Feature, built: ReturnType<typeof buildRequest>, settings: Awaited<ReturnType<typeof getSettings>>) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const msg = await client.messages.create(built.params);
    await recordUsage(settings, feature, built.params.model, msg.usage);

    if (msg.stop_reason === "refusal") {
      throw new HttpError(422, "The AI declined this request. Try rephrasing it.", { declined: true });
    }
    if (feature === "assistant") {
      // Tools run in the browser: send back the content blocks as-is (including thinking blocks, which
      // must be returned unchanged on the next request).
      return { content: msg.content, stop_reason: msg.stop_reason };
    }
    if (msg.stop_reason === "max_tokens") continue;
    const text = msg.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text ?? "";
    try {
      return { result: built.validate!(JSON.parse(text)) };
    } catch {
      // invalid JSON or failed validation: try once more
    }
  }
  throw new HttpError(502, "The AI's answer didn't pass our checks. Please try again.");
}
