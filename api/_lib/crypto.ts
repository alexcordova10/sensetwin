import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";

/*
  Encryption for everything we store about people: the Claude API key, account emails, personal data
  (profile, schedule, spots, readings) and saved buildings.

  Post-quantum design (version 2), in plain words:
    1. ML-KEM-768 (NIST FIPS 203, the U.S. standard for post-quantum key exchange) makes a brand-new random
       32-byte key for EVERY record, and "wraps" it so only our server's ML-KEM secret key can unwrap it.
       Quantum computers are expected to break today's public-key methods (RSA, elliptic curves); ML-KEM is
       built on lattice math that they are not known to break.
    2. That one-time key encrypts the record with ChaCha20-Poly1305 (a standard authenticated cipher, not AES).
       "Authenticated" means that if anyone changes even one byte of what's stored, opening it fails instead of
       returning garbage. The wrapped key is also covered by that check.
  Where the secret key comes from: the ML-KEM key pair is computed from the 32-byte SETTINGS_ENCRYPTION_KEY
  environment variable on Vercel (never in the database, never in git), so a database leak alone reveals nothing,
  and the team doesn't need a new secret.

  Records saved before this change (version 1) used AES-256-GCM. unseal() can still OPEN them so nobody loses
  their data; nothing new is ever written with AES. Old records are re-encrypted with version 2 the next time
  they are read, or all at once from /admin ("Re-encrypt stored data", see reencryptAll in migrate.ts).
*/

export type SealedV1 = { v: 1; iv: string; tag: string; ct: string };
export type SealedV2 = { v: 2; alg: "ML-KEM-768+ChaCha20-Poly1305"; kem: string; iv: string; tag: string; ct: string };
export type Sealed = SealedV1 | SealedV2;

const ALG = "ML-KEM-768+ChaCha20-Poly1305" as const;

function masterKey(): Buffer {
  const b64 = process.env.SETTINGS_ENCRYPTION_KEY;
  if (!b64) throw new Error("SETTINGS_ENCRYPTION_KEY is not set");
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("SETTINGS_ENCRYPTION_KEY must be 32 bytes (base64)");
  return key;
}

// The server's ML-KEM-768 key pair, computed once from the master key (same master key -> same key pair).
// HKDF stretches the 32-byte master key into the 64-byte seed ML-KEM needs, labelled so it can't be confused
// with any other use of the master key.
let keyPair: { publicKey: Uint8Array; secretKey: Uint8Array; from: string } | null = null;
function kemKeys() {
  const b64 = process.env.SETTINGS_ENCRYPTION_KEY ?? "";
  if (keyPair?.from !== b64) {
    const seed = new Uint8Array(hkdfSync("sha512", masterKey(), "sensetwin", "ml-kem-768 key pair v2", 64));
    keyPair = { ...ml_kem768.keygen(seed), from: b64 };
  }
  return keyPair;
}

// Turn ML-KEM's shared secret into the one-time ChaCha20-Poly1305 key (labelled, standard HKDF).
const dataKey = (shared: Uint8Array) => Buffer.from(hkdfSync("sha256", shared, "sensetwin", "record key v2", 32));

// Encrypt text. Every call makes a new one-time key (and a fresh nonce), so the same text never encrypts the same way twice.
export function seal(plaintext: string): SealedV2 {
  const { cipherText: kem, sharedSecret } = ml_kem768.encapsulate(kemKeys().publicKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("chacha20-poly1305", dataKey(sharedSecret), iv, { authTagLength: 16 });
  cipher.setAAD(kem); // tie the wrapped key to this record: swapping it in from another record fails
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { v: 2, alg: ALG, kem: Buffer.from(kem).toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

export function unseal(s: Sealed): string {
  if (s.v === 2) {
    const kem = Buffer.from(s.kem, "base64");
    // ML-KEM never reports a wrong key itself (it returns a different key); the Poly1305 check below catches it.
    const shared = ml_kem768.decapsulate(kem, kemKeys().secretKey);
    const decipher = createDecipheriv("chacha20-poly1305", dataKey(shared), Buffer.from(s.iv, "base64"), { authTagLength: 16 });
    decipher.setAAD(kem);
    decipher.setAuthTag(Buffer.from(s.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(s.ct, "base64")), decipher.final()]).toString("utf8");
  }
  if (s.v === 1) return unsealLegacyV1(s);
  throw new Error("Unknown encryption version");
}

// True for records still in the old (version 1, AES) format, which should be re-encrypted.
export const isLegacy = (s: unknown): s is SealedV1 => typeof s === "object" && s !== null && (s as { v?: unknown }).v === 1 && typeof (s as SealedV1).ct === "string";

// READ-ONLY support for records saved before the post-quantum switch. Never used to encrypt anything.
// Can be deleted once /admin reports no old records left.
function unsealLegacyV1(s: SealedV1): string {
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
