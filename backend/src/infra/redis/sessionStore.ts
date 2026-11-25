import { createHash, randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

export interface SessionRecord {
  userId: number;
  createdAt: number; // epoch ms
  /** How long this session lives without use. Sessions made before "remember me" existed have none and use the default. */
  ttlSeconds?: number;
}

/**
 * Login sessions in Redis. The browser holds a random 256-bit id; Redis stores only its SHA-256, so a leaked Redis
 * dump or log cannot be replayed as a cookie. Sessions expire after `ttlSeconds` of inactivity (sliding).
 */
export class SessionStore {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
    private readonly prefix = "bp:session:",
  ) {}

  /** `ttlSeconds` is how long this session lives without use; the default is the store's, "remember me" asks for longer. */
  async create(userId: number, ttlSeconds: number = this.ttlSeconds): Promise<string> {
    const id = randomBytes(32).toString("base64url");
    const record: SessionRecord = { userId, createdAt: Date.now(), ttlSeconds };
    await this.redis.set(this.key(id), JSON.stringify(record), "EX", ttlSeconds);
    // Secondary index so "log out everywhere" and password changes can revoke every session of a user. It only ever lives
    // longer (GT), so a short session made later never shortens the index of a long one.
    await this.redis.sadd(this.userKey(userId), this.digest(id));
    await this.redis.expire(this.userKey(userId), ttlSeconds * 2, "GT");
    return id;
  }

  /** Returns the session and extends its life, or null if it is unknown or expired. */
  async touch(id: string): Promise<SessionRecord | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) return null;
    const raw = await this.redis.get(this.key(id));
    if (!raw) return null;
    try {
      const record = JSON.parse(raw) as SessionRecord;
      // Sliding: each use pushes the end out by this session's own lifetime.
      await this.redis.expire(this.key(id), record.ttlSeconds ?? this.ttlSeconds);
      return record;
    } catch {
      return null;
    }
  }

  async destroy(id: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) return;
    const raw = await this.redis.get(this.key(id));
    await this.redis.del(this.key(id));
    if (raw) {
      try {
        const { userId } = JSON.parse(raw) as SessionRecord;
        await this.redis.srem(this.userKey(userId), this.digest(id));
      } catch {
        /* ignore a corrupt record: it is already deleted */
      }
    }
  }

  /** Revokes every session of a user, optionally keeping the current one. Returns how many were removed. */
  async destroyAllForUser(userId: number, keepId?: string): Promise<number> {
    const digests = await this.redis.smembers(this.userKey(userId));
    const keep = keepId ? this.digest(keepId) : null;
    let removed = 0;
    for (const d of digests) {
      if (d === keep) continue;
      removed += await this.redis.del(`${this.prefix}${d}`);
      await this.redis.srem(this.userKey(userId), d);
    }
    return removed;
  }

  private digest(id: string): string {
    return createHash("sha256").update(id).digest("hex");
  }
  private key(id: string): string {
    return `${this.prefix}${this.digest(id)}`;
  }
  private userKey(userId: number): string {
    return `${this.prefix}user:${userId}`;
  }
}
