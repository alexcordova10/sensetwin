import { handle, json } from "./_lib/http.js";
import { FEATURES, getSettings, readApiKey } from "./_lib/settings.js";
import { monthSpend } from "./_lib/usage.js";

// What the public site needs to know: which AI features are on and whether we're in demo mode.
// No secrets, no key details.
export const GET = handle(async () => {
  const s = await getSettings();
  const hasKey = Boolean(await readApiKey());
  const overBudget = (await monthSpend()) >= s.monthlyBudgetUsd;
  const demo = s.site.demoOverride || !hasKey || overBudget;
  return json(
    {
      features: Object.fromEntries(FEATURES.map((f) => [f, s.features[f]])),
      demo,
      bannerText: s.site.bannerText,
      featuredStates: s.site.featuredStates,
      dataVersion: s.site.dataVersion,
    },
    200,
    { "cache-control": "public, max-age=30" },
  );
});
