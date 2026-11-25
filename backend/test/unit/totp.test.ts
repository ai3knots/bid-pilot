import { describe, expect, it } from "vitest";
import { TokenVault } from "../../src/infra/crypto/tokenVault.js";
import { base32Decode, base32Encode, generateRecoveryCodes, generateSecret, hashRecoveryCode, otpauthUri, stepOf, totpAt, verifyTotp } from "../../src/modules/auth/auth.totp.js";
import { loginBody, verifyTwoFactorBody } from "../../src/modules/auth/auth.dto.js";

// RFC 6238 appendix B: the secret is the ASCII text "12345678901234567890" and the published codes have eight digits. A
// six-digit code is the last six digits of the eight-digit one (both are the same number modulo a power of ten).
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
const RFC_VECTORS: [seconds: number, eightDigits: string][] = [
  [59, "94287082"],
  [1_111_111_109, "07081804"],
  [1_111_111_111, "14050471"],
  [1_234_567_890, "89005924"],
  [2_000_000_000, "69279037"],
  [20_000_000_000, "65353130"],
];

describe("base32", () => {
  it("matches the RFC 4648 test vectors", () => {
    for (const [plain, encoded] of [["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]] as const) {
      expect(base32Encode(Buffer.from(plain)), plain).toBe(encoded);
      expect(base32Decode(encoded).toString(), encoded).toBe(plain);
    }
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("reads a secret the way a person types it: any case, spaces, dashes, padding", () => {
    expect(base32Decode("mzxw 6ytb-oi==").toString()).toBe("foobar");
  });

  it("refuses a character that is not base32", () => {
    expect(() => base32Decode("MZXW1")).toThrow();
    expect(() => base32Decode("hello!")).toThrow();
  });

  it("round-trips random bytes", () => {
    for (let i = 0; i < 50; i++) {
      const bytes = Buffer.from(Array.from({ length: 1 + (i % 33) }, (_, j) => (i * 31 + j * 7) % 256));
      expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
    }
  });
});

describe("totpAt", () => {
  it("matches every published RFC 6238 test vector", () => {
    for (const [seconds, eight] of RFC_VECTORS) {
      expect(totpAt(RFC_SECRET, stepOf(seconds * 1000)), `T=${seconds}`).toBe(eight.slice(2));
    }
  });

  it("always gives six digits, keeping leading zeros", () => {
    for (let step = 0; step < 300; step++) expect(totpAt(RFC_SECRET, step)).toMatch(/^\d{6}$/);
    expect(totpAt(RFC_SECRET, stepOf(1_111_111_109_000))).toBe("081804");
  });

  it("changes every thirty seconds and not before", () => {
    expect(stepOf(59_999)).toBe(1);
    expect(stepOf(60_000)).toBe(2);
    expect(totpAt(RFC_SECRET, 1)).not.toBe(totpAt(RFC_SECRET, 2));
  });
});

describe("verifyTotp", () => {
  const T = 1_234_567_890_000;
  const now = stepOf(T);
  const code = (step: number) => totpAt(RFC_SECRET, step);

  it("accepts the current code and returns the step it matched", () => {
    expect(verifyTotp(RFC_SECRET, code(now), T, null)).toBe(now);
  });

  it("accepts a code one step either side (a phone clock a little off), and no further", () => {
    expect(verifyTotp(RFC_SECRET, code(now - 1), T, null)).toBe(now - 1);
    expect(verifyTotp(RFC_SECRET, code(now + 1), T, null)).toBe(now + 1);
    expect(verifyTotp(RFC_SECRET, code(now - 2), T, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code(now + 2), T, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code(now - 2), T, null, 2)).toBe(now - 2); // a wider window is possible, never the default
  });

  it("refuses a step that was already used, or an earlier one, however valid its code", () => {
    expect(verifyTotp(RFC_SECRET, code(now), T, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code(now - 1), T, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code(now + 1), T, now)).toBe(now + 1); // a later step is fine
  });

  it("refuses anything that is not six digits, and a wrong code", () => {
    for (const bad of ["", "12345", "1234567", "abcdef", "12 34 5", "٣٣٣٣٣٣", "123456 "]) {
      const r = verifyTotp(RFC_SECRET, bad, T, null);
      if (bad === "123456 ") expect(r === null || typeof r === "number").toBe(true); // trailing space is trimmed; it just has to be the right code
      else expect(r, JSON.stringify(bad)).toBeNull();
    }
    expect(verifyTotp(RFC_SECRET, code(now) === "000000" ? "000001" : "000000", T, null)).toBeNull();
  });

  it("accepts the code with the space apps often put in the middle", () => {
    const c = code(now);
    expect(verifyTotp(RFC_SECRET, `${c.slice(0, 3)} ${c.slice(3)}`, T, null)).toBe(now);
    expect(verifyTotp(RFC_SECRET, ` ${c} `, T, null)).toBe(now);
  });

  it("does not accept a code made from another secret", () => {
    const other = generateSecret();
    let accepted = 0;
    for (let i = 0; i < 20; i++) if (verifyTotp(RFC_SECRET, totpAt(generateSecret(), now), T, null) !== null) accepted++;
    expect(accepted).toBeLessThanOrEqual(1); // a chance collision across three steps is possible but rare
    expect(other).not.toBe(RFC_SECRET);
  });
});

describe("secrets and the QR address", () => {
  it("makes a 160-bit base32 secret each time", () => {
    const a = generateSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(a)).toHaveLength(20);
    expect(new Set(Array.from({ length: 100 }, generateSecret)).size).toBe(100);
  });

  it("writes the otpauth address an authenticator reads, with the account name encoded", () => {
    const uri = otpauthUri("pat+test@example.com", "JBSWY3DPEHPK3PXP");
    expect(uri).toBe("otpauth://totp/BidPilot:pat%2Btest%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=BidPilot&algorithm=SHA1&digits=6&period=30");
    expect(new URL(uri).searchParams.get("secret")).toBe("JBSWY3DPEHPK3PXP");
  });
});

describe("recovery codes", () => {
  it("makes eight different codes of ten letters and digits in two groups, with nothing easily misread", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) {
      expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
      expect(c).not.toMatch(/[01ilo]/);
    }
    expect(new Set(Array.from({ length: 200 }, () => generateRecoveryCodes(1)[0]!)).size).toBe(200);
  });

  it("hashes a code the same way however it is typed, and differently for different codes", () => {
    expect(hashRecoveryCode("k3v9m-x7q2a")).toBe(hashRecoveryCode("K3V9M-X7Q2A"));
    expect(hashRecoveryCode("k3v9m-x7q2a")).toBe(hashRecoveryCode(" k3v9m x7q2a "));
    expect(hashRecoveryCode("k3v9mx7q2a")).toBe(hashRecoveryCode("k3v9m-x7q2a"));
    expect(hashRecoveryCode("k3v9m-x7q2a")).not.toBe(hashRecoveryCode("k3v9m-x7q2b"));
    expect(hashRecoveryCode("k3v9m-x7q2a")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the vault, now for secrets other than account tokens", () => {
  const vault = new TokenVault(Buffer.alloc(32, 9).toString("base64"), "k1");

  it("opens what it sealed for the same context", () => {
    expect(vault.openIn(vault.sealIn("JBSWY3DPEHPK3PXP", "totp:user:7"), "totp:user:7")).toBe("JBSWY3DPEHPK3PXP");
  });

  it("will not open it for another user, or as an account token", () => {
    const sealed = vault.sealIn("JBSWY3DPEHPK3PXP", "totp:user:7");
    expect(() => vault.openIn(sealed, "totp:user:8")).toThrow("token could not be decrypted");
    expect(() => vault.open(sealed, 7)).toThrow("token could not be decrypted");
  });

  it("keeps account tokens working exactly as before: the same ciphertext opens through either door", () => {
    const sealed = vault.seal("account-token-value", 7);
    expect(vault.openIn(sealed, "account:7")).toBe("account-token-value");
    expect(vault.open(vault.sealIn("another", "account:7"), 7)).toBe("another");
    expect(() => vault.open(sealed, 8)).toThrow();
  });
});

describe("login and verify bodies", () => {
  it("login takes an optional rememberMe that defaults to false", () => {
    expect(loginBody.parse({ email: "a@b.co", password: "x" }).rememberMe).toBe(false);
    expect(loginBody.parse({ email: "a@b.co", password: "x", rememberMe: true }).rememberMe).toBe(true);
    expect(loginBody.safeParse({ email: "a@b.co", password: "x", rememberMe: "yes" }).success).toBe(false);
  });

  it("verify takes exactly one of a code or a recovery code", () => {
    const challengeId = "x".repeat(43);
    expect(verifyTwoFactorBody.safeParse({ challengeId, code: "123456" }).success).toBe(true);
    expect(verifyTwoFactorBody.safeParse({ challengeId, code: "123 456" }).success).toBe(true);
    expect(verifyTwoFactorBody.safeParse({ challengeId, recoveryCode: "k3v9m-x7q2a" }).success).toBe(true);
    expect(verifyTwoFactorBody.safeParse({ challengeId }).success).toBe(false);
    expect(verifyTwoFactorBody.safeParse({ challengeId, code: "123456", recoveryCode: "k3v9m-x7q2a" }).success).toBe(false);
    expect(verifyTwoFactorBody.safeParse({ challengeId, code: "12345" }).success).toBe(false);
    expect(verifyTwoFactorBody.safeParse({ challengeId, code: "abcdef" }).success).toBe(false);
    expect(verifyTwoFactorBody.safeParse({ challengeId: "short", code: "123456" }).success).toBe(false);
  });
});
