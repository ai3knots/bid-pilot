import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TokenVault } from "../../src/infra/crypto/tokenVault.js";
import { dummyHash, hashPassword, verifyPassword } from "../../src/infra/crypto/password.js";

const key = () => randomBytes(32).toString("base64");
const TOKEN = "SECRET-TOKEN-VALUE-0123456789";

describe("TokenVault", () => {
  it("round-trips a token", () => {
    const v = new TokenVault(key(), "k1");
    expect(v.open(v.seal(TOKEN, 7), 7)).toBe(TOKEN);
  });

  it("never stores the plaintext and uses a fresh IV every time", () => {
    const v = new TokenVault(key(), "k1");
    const a = v.seal(TOKEN, 7);
    const b = v.seal(TOKEN, 7);
    expect(JSON.stringify(a)).not.toContain(TOKEN);
    expect(Buffer.from(a.ciphertext, "base64").toString("utf8")).not.toContain(TOKEN);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(Buffer.from(a.iv, "base64")).toHaveLength(12);
    expect(a.keyId).toBe("k1");
  });

  it("refuses a ciphertext moved to another account's row", () => {
    const v = new TokenVault(key(), "k1");
    expect(() => v.open(v.seal(TOKEN, 7), 8)).toThrow("token could not be decrypted");
  });

  it("refuses the wrong key, a relabelled key id and tampered data, without leaking anything", () => {
    const v = new TokenVault(key(), "k1");
    const sealed = v.seal(TOKEN, 7);
    expect(() => new TokenVault(key(), "k1").open(sealed, 7)).toThrow("token could not be decrypted");
    expect(() => v.open({ ...sealed, keyId: "k2" }, 7)).toThrow(/not the configured key/);
    const flipped = Buffer.from(sealed.ciphertext, "base64");
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    const errors: string[] = [];
    for (const bad of [{ ...sealed, ciphertext: flipped.toString("base64") }, { ...sealed, authTag: Buffer.alloc(16).toString("base64") }, { ...sealed, iv: randomBytes(12).toString("base64") }]) {
      try {
        v.open(bad, 7);
      } catch (e) {
        errors.push((e as Error).message + String((e as Error).stack));
      }
    }
    expect(errors).toHaveLength(3);
    for (const e of errors) expect(e).not.toContain(TOKEN);
  });

  it("rejects bad keys and empty tokens", () => {
    expect(() => new TokenVault(randomBytes(16).toString("base64"), "k1")).toThrow(/32 bytes/);
    expect(() => new TokenVault(key(), "k1").seal("", 1)).toThrow();
  });

  it("does not expose the key when printed", () => {
    const k = key();
    const v = new TokenVault(k, "k1");
    expect(JSON.stringify(v)).not.toContain(k);
    expect(String(Object.values(v))).not.toContain(k);
  });
});

describe("password hashing", () => {
  it("hashes with Argon2id and verifies", async () => {
    const h = await hashPassword("correct horse battery staple");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(h).not.toContain("correct horse");
    expect(await verifyPassword(h, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(h, "wrong")).toBe(false);
  });

  it("salts: the same password gives different hashes", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  it("treats a malformed hash as a failed login rather than throwing", async () => {
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });

  it("the dummy hash is a real hash that nothing matches", async () => {
    const d = await dummyHash();
    expect(d.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(d, "")).toBe(false);
    expect(await dummyHash()).toBe(d);
  });
});
