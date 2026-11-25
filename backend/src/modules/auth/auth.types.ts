/** What AuthService needs from the session store and the login throttle. Implemented in infra, wired in the container. */
export interface SessionPort {
  create(userId: number, ttlSeconds?: number): Promise<string>;
  touch(id: string): Promise<{ userId: number } | null>;
  destroy(id: string): Promise<void>;
  destroyAllForUser(userId: number, keepId?: string): Promise<number>;
}

/** The half-finished sign-in between a correct password and a correct code. Implemented in infra, wired in the container. */
export interface ChallengePort {
  create(challenge: { userId: number; rememberMe: boolean }): Promise<string>;
  peek(id: string): Promise<{ userId: number; rememberMe: boolean } | null>;
  consume(id: string): Promise<{ userId: number; rememberMe: boolean } | null>;
  recordFailure(id: string): Promise<number>;
}

/** Encrypts and decrypts the authenticator secret, bound to a named context so it cannot be moved to another user. */
export interface SecretVaultPort {
  sealIn(plaintext: string, context: string): { ciphertext: string; iv: string; authTag: string; keyId: string };
  openIn(sealed: { ciphertext: string; iv: string; authTag: string; keyId: string }, context: string): string;
}

export interface AttemptLimiterPort {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
  reset(scope: string, subject: string): Promise<void>;
}

export const SESSION_COOKIE = "bp_sid";
