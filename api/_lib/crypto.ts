import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/*
  Encryption for the Claude API key.
  AES-256-GCM: a standard, authenticated cipher. "Authenticated" means that if anyone changes even one
  byte of the stored ciphertext, decryption fails instead of returning garbage.
  The 32-byte master key lives only in the SETTINGS_ENCRYPTION_KEY environment variable on Vercel,
  never in the database, so a database leak alone does not reveal the API key.
*/

export type Sealed = { v: 1; iv: string; tag: string; ct: string };

function masterKey(): Buffer {
  const b64 = process.env.SETTINGS_ENCRYPTION_KEY;
  if (!b64) throw new Error("SETTINGS_ENCRYPTION_KEY is not set");
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("SETTINGS_ENCRYPTION_KEY must be 32 bytes (base64)");
  return key;
}

// Encrypt a secret. A fresh random 12-byte IV each time means the same key never encrypts the same way twice.
export function seal(plaintext: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

export function unseal(s: Sealed): string {
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(s.iv, "base64"));
  decipher.setAuthTag(Buffer.from(s.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(s.ct, "base64")), decipher.final()]).toString("utf8");
}

// One-way hash used to count visitors without storing their IP address.
// Salted with a server secret so the hash can't be reversed by trying every IP.
export function hashId(value: string, salt = ""): string {
  const pepper = process.env.SESSION_SECRET ?? "dev-only-pepper";
  return createHash("sha256").update(`${pepper}|${salt}|${value}`).digest("hex").slice(0, 24);
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
