// Time-based one-time passwords (RFC 6238 on top of RFC 4226) and the recovery codes that go with them. Pure and built on
// node:crypto alone: no clock, no storage, no network. The authenticator app and this code agree because both follow the RFC.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The period a code is valid for, and how many digits it has (what every authenticator app assumes). */
export const STEP_SECONDS = 30;
export const DIGITS = 6;
/** A code from one step either side is accepted, which absorbs a phone clock that is a little off. */
export const DEFAULT_WINDOW = 1;

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** Reads a base32 secret the way people type it: any case, with or without spaces, dashes or padding. */
export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = BASE32.indexOf(ch);
    if (index < 0) throw new Error("not a base32 secret");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 160 random bits, as the RFC recommends, written in base32 for the authenticator app. */
export const generateSecret = (): string => base32Encode(randomBytes(20));

/** The step (counter) a moment falls in. */
export const stepOf = (ms: number): number => Math.floor(ms / 1000 / STEP_SECONDS);

/** The code for one step: HMAC-SHA1 of the counter, cut down to six digits (RFC 4226 section 5.3). */
export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary = (((hmac[offset] ?? 0) & 0x7f) << 24) | (((hmac[offset + 1] ?? 0) & 0xff) << 16) | (((hmac[offset + 2] ?? 0) & 0xff) << 8) | ((hmac[offset + 3] ?? 0) & 0xff);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

const sameText = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The step a code matches (within `window` steps of now), or null if it matches none. A step at or before `lastStep` is
 * refused: a code that was already used once cannot be used again, whatever the window says.
 */
export function verifyTotp(secret: string, code: string, nowMs: number, lastStep: number | null, window = DEFAULT_WINDOW): number | null {
  const typed = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(typed)) return null;
  const now = stepOf(nowMs);
  for (let step = now - window; step <= now + window; step++) {
    if (lastStep !== null && step <= lastStep) continue;
    if (sameText(totpAt(secret, step), typed)) return step;
  }
  return null;
}

/** The address an authenticator app reads from the QR code to add the account. */
export function otpauthUri(email: string, secret: string, issuer = "BidPilot"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

// No 0, 1, i, l, o: they are the characters people misread when copying a code by hand.
const RECOVERY_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
const RECOVERY_GROUP = 5;

/** Ten letters and digits in two groups ("k3v9m-x7q2a"), drawn from a CSPRNG. About 50 bits each. */
export function generateRecoveryCodes(count = 8): string[] {
  const group = () => Array.from({ length: RECOVERY_GROUP }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join("");
  return Array.from({ length: count }, () => `${group()}-${group()}`);
}

/** What is stored in place of a recovery code: a hash of it, spelled the one way however the person types it. */
export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(code.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
}
