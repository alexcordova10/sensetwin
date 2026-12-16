import { z } from "zod";
import { handle, json, readJson, HttpError } from "./_lib/http.js";
import { requireAdmin } from "./_lib/session.js";
import {
  apiKeyStatus, FEATURE_LABELS, getSettings, looksLikeApiKey, MODEL_CHOICES, RECOMMENDED_MODELS, removeApiKey,
  saveApiKey, saveSettings, SettingsSchema,
} from "./_lib/settings.js";
import { audit } from "./_lib/usage.js";
import { hasPersistentStore, store } from "./_lib/store.js";
import { legacyCount, reencryptAll } from "./_lib/migrate.js";

/*
  GET  -> current settings + API key STATUS (set / last 4 / date). The key itself is never returned.
  POST -> {action: "update" | "save_key" | "remove_key" | "clear_explain_cache" | "reencrypt", ...}
*/

async function snapshot() {
  return {
    settings: await getSettings(),
    key: await apiKeyStatus(),
    storage: hasPersistentStore() ? "connected" : "temporary",
    choices: { models: MODEL_CHOICES, recommended: RECOMMENDED_MODELS, labels: FEATURE_LABELS },
    explainCacheCount: (await store().keys("explain:*")).length,
    encryption: { scheme: "ML-KEM-768 + ChaCha20-Poly1305 (post-quantum)", oldRecordsLeft: await legacyCount() },
  };
}

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), settings: SettingsSchema }),
  z.object({ action: z.literal("save_key"), key: z.string().trim().max(400) }),
  z.object({ action: z.literal("remove_key") }),
  z.object({ action: z.literal("clear_explain_cache") }),
  z.object({ action: z.literal("reencrypt") }),
]);

export const GET = handle(async (req) => {
  await requireAdmin(req);
  return json(await snapshot());
});

export const POST = handle(async (req) => {
  await requireAdmin(req);
  // On the live site, refuse to save into temporary memory: it would silently vanish.
  if (!hasPersistentStore() && process.env.VERCEL_ENV === "production") {
    throw new HttpError(503, "Storage isn't connected yet, so settings can't be saved. Add Upstash Redis in Vercel first.");
  }
  const parsed = Action.safeParse(await readJson(req, 50_000));
  if (!parsed.success) throw new HttpError(400, "Invalid settings.");
  const a = parsed.data;
  switch (a.action) {
    case "update":
      await saveSettings(a.settings);
      await audit(req, "settings_updated");
      break;
    case "save_key":
      if (!looksLikeApiKey(a.key)) throw new HttpError(400, "That doesn't look like a Claude API key (it should start with sk-ant-).");
      await saveApiKey(a.key);
      await audit(req, "api_key_saved");
      break;
    case "remove_key":
      await removeApiKey();
      await audit(req, "api_key_removed");
      break;
    case "clear_explain_cache": {
      const keys = await store().keys("explain:*");
      await Promise.all(keys.map((k) => store().del(k)));
      await audit(req, `explain_cache_cleared:${keys.length}`);
      break;
    }
    case "reencrypt": {
      const r = await reencryptAll();
      await audit(req, `reencrypted:${r.upgraded}:failed:${r.failed}`);
      return json({ ...(await snapshot()), reencrypted: r });
    }
  }
  return json(await snapshot());
});
