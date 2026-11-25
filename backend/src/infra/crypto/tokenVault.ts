import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface SealedToken {
  ciphertext: string; // base64
  iv: string; // base64, 12 bytes, random per encryption
  authTag: string; // base64, 16 bytes
  keyId: string;
}

/**
 * Encrypts Freelancer tokens at rest with AES-256-GCM. The account id and key id are bound in as additional
 * authenticated data, so a ciphertext copied onto another account's row (or relabelled with another key id)
 * fails to decrypt instead of silently working. The key lives in the environment, never in the database.
 *
 * Errors never include the key, the token or the ciphertext.
 */
export class TokenVault {
  readonly #key: Buffer;
  readonly keyId: string;

  constructor(keyBase64: string, keyId: string) {
    const key = Buffer.from(keyBase64, "base64");
    if (key.length !== 32) throw new Error("TOKEN_ENC_KEY must decode to 32 bytes");
    this.#key = key;
    this.keyId = keyId;
  }

  seal(plaintext: string, accountId: number): SealedToken {
    return this.sealIn(plaintext, `account:${accountId}`);
  }

  open(sealed: SealedToken, accountId: number): string {
    return this.openIn(sealed, `account:${accountId}`);
  }

  /**
   * The same encryption for any other secret, bound to a named context such as "totp:user:7". A ciphertext sealed for one
   * context fails to open in another, so a user's secret cannot be copied onto another user's row or onto an account.
   */
  sealIn(plaintext: string, context: string): SealedToken {
    if (!plaintext) throw new Error("cannot seal an empty token");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(this.#aad(context, this.keyId));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return {
      ciphertext: ciphertext.toString("base64"),
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      keyId: this.keyId,
    };
  }

  openIn(sealed: SealedToken, context: string): string {
    if (sealed.keyId !== this.keyId) throw new Error(`token was sealed with key "${sealed.keyId}", which is not the configured key`);
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#key, Buffer.from(sealed.iv, "base64"));
      decipher.setAAD(this.#aad(context, sealed.keyId));
      decipher.setAuthTag(Buffer.from(sealed.authTag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8");
    } catch {
      // Wrong key, wrong account, or tampered data. Say nothing more.
      throw new Error("token could not be decrypted");
    }
  }

  #aad(context: string, keyId: string): Buffer {
    return Buffer.from(`bidpilot:${context}:key:${keyId}`, "utf8");
  }
}
