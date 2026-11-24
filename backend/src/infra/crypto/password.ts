import { hash, verify, type Algorithm } from "@node-rs/argon2";

// Argon2id (enum value 2; the package's `Algorithm` is an ambient const enum, which `verbatimModuleSyntax` cannot import
// as a value) with OWASP's minimum recommended parameters: 19 MiB, 2 passes, 1 lane.
const ARGON2ID = 2 as Algorithm;
const OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false; // malformed hash or parameters: treat as a failed login, never as an error to the caller
  }
}

let dummy: Promise<string> | undefined;
/**
 * A real hash that no password matches. Login verifies against it when the email is unknown, so an unknown email
 * and a wrong password cost the same time and cannot be told apart by timing.
 */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword("not-a-real-password-" + Math.random().toString(36));
  return dummy;
}
