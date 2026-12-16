import { store } from "./store.js";
import { isLegacy, seal, unseal, type Sealed } from "./crypto.js";

/*
  Move every stored record from the old encryption (version 1, AES-256-GCM) to the post-quantum one
  (version 2, ML-KEM-768 + ChaCha20-Poly1305). Run from /admin with "Re-encrypt stored data".
  Each record is opened and sealed again; its content doesn't change. Safe to run more than once: records
  already on version 2 are skipped. When it reports 0 left, the AES reading code in crypto.ts can be removed.

  Where encrypted records live (key pattern -> which field is encrypted):
*/
const PLACES: { pattern: string; field: "sealed" | "email" | null }[] = [
  { pattern: "secret:anthropic", field: "sealed" }, // the Claude API key
  { pattern: "acct:user:*", field: "email" }, // account emails
  { pattern: "acct:data:*", field: null }, // profile, schedule, spots, readings, calibration
  { pattern: "acct:twin:*:chunk:*", field: null }, // saved buildings, ~0.5 MB pieces
  { pattern: "admintwin:chunk:*", field: null }, // the team admin's buildings
];

const legacyIn = (value: unknown, field: string | null): Sealed | null => {
  const s = field ? (value as Record<string, unknown> | null)?.[field] : value;
  return isLegacy(s) ? s : null;
};

// Re-seal a record if it is still on version 1. Returns true if it was upgraded.
export async function upgradeRecord(key: string, value: unknown, field: string | null): Promise<boolean> {
  const old = legacyIn(value, field);
  if (!old) return false;
  const fresh = seal(unseal(old));
  await store().set(key, field ? { ...(value as object), [field]: fresh } : fresh);
  return true;
}

export async function legacyCount(): Promise<number> {
  let n = 0;
  for (const { pattern, field } of PLACES) {
    for (const key of await store().keys(pattern)) if (legacyIn(await store().get(key), field)) n++;
  }
  return n;
}

export async function reencryptAll(): Promise<{ upgraded: number; failed: number }> {
  let upgraded = 0, failed = 0;
  for (const { pattern, field } of PLACES) {
    for (const key of await store().keys(pattern)) {
      try {
        if (await upgradeRecord(key, await store().get(key), field)) upgraded++;
      } catch {
        failed++; // unreadable with the current key (e.g. after a key rotation): left as is, never logged
      }
    }
  }
  return { upgraded, failed };
}
