import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

export type IdempotencyState = { state: "new" } | { state: "inflight" } | { state: "done"; value: string };

/**
 * Makes a repeated request (a double click, a retry after a timeout) harmless: the first request with a given key does
 * the work, a repeat while it runs is refused, and a repeat after it finished gets the same result back. Keys are hashed
 * so the client's key never sits in Redis, and an unfinished marker expires on its own if the process dies.
 */
export class IdempotencyStore {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bp:idem:",
    private readonly doneTtlSeconds = 86_400,
    private readonly inflightTtlSeconds = 120,
  ) {}

  async begin(scope: string, key: string): Promise<IdempotencyState> {
    const k = this.key(scope, key);
    if ((await this.redis.set(k, "inflight", "EX", this.inflightTtlSeconds, "NX")) === "OK") return { state: "new" };
    const current = await this.redis.get(k);
    if (current === null) return this.begin(scope, key); // it expired between the two calls: take it
    return current === "inflight" ? { state: "inflight" } : { state: "done", value: current };
  }

  async complete(scope: string, key: string, value: string): Promise<void> {
    await this.redis.set(this.key(scope, key), value, "EX", this.doneTtlSeconds);
  }

  /** The work failed: forget the key so the client can retry with it. */
  async abort(scope: string, key: string): Promise<void> {
    await this.redis.del(this.key(scope, key));
  }

  private key(scope: string, key: string): string {
    return `${this.prefix}${scope}:${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  }
}
