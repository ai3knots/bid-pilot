import type { Redis } from "ioredis";

/** A small Redis cache of JSON values with an expiry. A cache that cannot be read or written is skipped, never fatal. */
export class JsonCache {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bp:cache:",
  ) {}

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.redis.get(this.prefix + key);
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(this.prefix + key, JSON.stringify(value), "EX", ttlSeconds);
    } catch {
      // Caching is an optimisation; the answer is already in hand.
    }
  }
}
