import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { MemoryStore, setStoreForTests, store } from "../../api/_lib/store";
import { isLegacy, seal, unseal, type SealedV1 } from "../../api/_lib/crypto";
import { legacyCount, reencryptAll } from "../../api/_lib/migrate";
import { readData } from "../../api/_lib/accounts";

const MASTER = randomBytes(32).toString("base64");
process.env.SETTINGS_ENCRYPTION_KEY = MASTER;
process.env.SESSION_SECRET = randomBytes(32).toString("hex");

// What the app used to write (version 1, AES-256-GCM), made here only to test that old records still open.
function oldStyleSeal(text: string): SealedV1 {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(MASTER, "base64"), iv);
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

const flip = (b64: string, i = 0) => {
  const b = Buffer.from(b64, "base64");
  b[i] ^= 1;
  return b.toString("base64");
};

beforeEach(() => {
  process.env.SETTINGS_ENCRYPTION_KEY = MASTER;
  setStoreForTests(new MemoryStore());
});

describe("post-quantum encryption (ML-KEM-768 + ChaCha20-Poly1305)", () => {
  it("writes version 2 with an ML-KEM-768 ciphertext, never AES", () => {
    const s = seal("hello");
    expect(s.v).toBe(2);
    expect(s.alg).toBe("ML-KEM-768+ChaCha20-Poly1305");
    expect(Buffer.from(s.kem, "base64").length).toBe(1088); // ML-KEM-768 ciphertext size (FIPS 203)
    expect(unseal(s)).toBe("hello");
  });
  it("round-trips large text (a 0.5 MB building piece) and unicode", () => {
    const big = "é🙂".repeat(100_000) + "x".repeat(200_000);
    expect(unseal(seal(big))).toBe(big);
  });
  it("uses a new one-time key every time", () => {
    const a = seal("same"), b = seal("same");
    expect(a.kem).not.toBe(b.kem);
    expect(a.ct).not.toBe(b.ct);
  });
  it("refuses any tampering: data, tag, nonce or wrapped key", () => {
    const s = seal("secret");
    expect(() => unseal({ ...s, ct: flip(s.ct) })).toThrow();
    expect(() => unseal({ ...s, tag: flip(s.tag) })).toThrow();
    expect(() => unseal({ ...s, iv: flip(s.iv) })).toThrow();
    expect(() => unseal({ ...s, kem: flip(s.kem, 500) })).toThrow();
    expect(() => unseal({ ...s, kem: seal("other").kem })).toThrow(); // wrapped key from another record
  });
  it("cannot be opened with a different master key", () => {
    const s = seal("secret");
    process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    expect(() => unseal(s)).toThrow();
  });
  it("same master key gives the same key pair (records survive a server restart)", async () => {
    const s = seal("persisted");
    vi.resetModules(); // like a new server process: the key pair is computed again from the master key
    const fresh = await import("../../api/_lib/crypto");
    expect(fresh.unseal(s)).toBe("persisted");
  });
});

describe("records saved before the switch (AES, version 1)", () => {
  it("still open, and are recognised as old", () => {
    const old = oldStyleSeal("legacy");
    expect(isLegacy(old)).toBe(true);
    expect(unseal(old)).toBe("legacy");
  });
  it("are re-encrypted when read", async () => {
    await store().set("acct:data:u1", oldStyleSeal(JSON.stringify({ a: 1 })));
    expect(await readData("u1")).toEqual({ a: 1 });
    const after = await store().get<{ v: number }>("acct:data:u1");
    expect(after!.v).toBe(2);
    expect(await readData("u1")).toEqual({ a: 1 });
  });
  it("are all re-encrypted by the admin action, content unchanged", async () => {
    await store().set("secret:anthropic", { sealed: oldStyleSeal("sk-ant-key"), last4: "-key", savedAt: "x" });
    await store().set("acct:user:u1", { id: "u1", email: oldStyleSeal("a@b.c"), hash: "h", created: "x" });
    await store().set("acct:data:u1", oldStyleSeal("{}"));
    await store().set("acct:twin:u1:chunk:b1:0", oldStyleSeal("{\"piece\":0}"));
    await store().set("admintwin:chunk:b2:0", oldStyleSeal("{\"piece\":1}"));
    await store().set("acct:data:u2", seal("{\"new\":true}"));
    expect(await legacyCount()).toBe(5);
    expect(await reencryptAll()).toEqual({ upgraded: 5, failed: 0 });
    expect(await legacyCount()).toBe(0);
    const key = await store().get<{ sealed: SealedV1; last4: string }>("secret:anthropic");
    expect(unseal(key!.sealed)).toBe("sk-ant-key");
    expect(key!.last4).toBe("-key");
    const user = await store().get<{ email: SealedV1; hash: string }>("acct:user:u1");
    expect(unseal(user!.email)).toBe("a@b.c");
    expect(user!.hash).toBe("h");
    expect(unseal((await store().get("acct:twin:u1:chunk:b1:0"))!)).toBe("{\"piece\":0}");
    expect(unseal((await store().get("admintwin:chunk:b2:0"))!)).toBe("{\"piece\":1}");
    expect(await reencryptAll()).toEqual({ upgraded: 0, failed: 0 }); // safe to run again
  });
});
