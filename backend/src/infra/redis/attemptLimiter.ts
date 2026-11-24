import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

export interface LimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Fixed-window attempt counter in Redis, used to slow password guessing. Keys are hashed so an email address never
 * appears in Redis. `hit` counts an attempt and says whether it is still within the limit; `reset` forgives a
 * subject after a successful login.
 */
export class AttemptLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bp:rl:",
  ) {}

  async hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<LimitResult> {
    const key = this.key(scope, subject);
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, windowSeconds);
    if (count <= limit) return { allowed: true, retryAfterSeconds: 0 };
    const ttl = await this.redis.ttl(key);
    if (ttl < 0) await this.redis.expire(key, windowSeconds); // a key without expiry would block forever
    return { allowed: false, retryAfterSeconds: ttl > 0 ? ttl : windowSeconds };
  }

  async reset(scope: string, subject: string): Promise<void> {
    await this.redis.del(this.key(scope, subject));
  }

  private key(scope: string, subject: string): string {
    return `${this.prefix}${scope}:${createHash("sha256").update(subject.toLowerCase()).digest("hex").slice(0, 32)}`;
  }
}
