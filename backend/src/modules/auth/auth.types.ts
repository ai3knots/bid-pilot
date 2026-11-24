/** What AuthService needs from the session store and the login throttle. Implemented in infra, wired in the container. */
export interface SessionPort {
  create(userId: number): Promise<string>;
  touch(id: string): Promise<{ userId: number } | null>;
  destroy(id: string): Promise<void>;
  destroyAllForUser(userId: number, keepId?: string): Promise<number>;
}

export interface AttemptLimiterPort {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
  reset(scope: string, subject: string): Promise<void>;
}

export const SESSION_COOKIE = "bp_sid";
