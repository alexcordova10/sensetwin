import { handle, json } from "./_lib/http";
import { requireAdmin } from "./_lib/session";
import { getSettings } from "./_lib/settings";
import { auditLog, monthSpend, usageLastDays } from "./_lib/usage";

// Usage & cost: calls, tokens, cache hits and estimated cost per day and feature, plus the audit log.
export const GET = handle(async (req) => {
  await requireAdmin(req);
  const s = await getSettings();
  return json({
    days: await usageLastDays(30),
    monthSpendUsd: await monthSpend(),
    monthlyBudgetUsd: s.monthlyBudgetUsd,
    audit: await auditLog(),
  });
});
