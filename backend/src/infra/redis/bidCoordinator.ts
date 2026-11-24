import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

const UNLOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/**
 * Keeps bidding orderly per account: at most one bid in flight (a lock), and a minimum gap between consecutive bids (a
 * "next allowed time" slot), which is the PRD's time interval (FR-073). Both live in Redis so every bid worker agrees.
 * The lock has a time limit so a crashed worker cannot hold an account forever.
 */
export class BidCoordinator {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "bp:bid:",
  ) {}

  /** A lock token if the account was free, otherwise null. */
  async tryLock(accountId: number, ttlMs: number): Promise<string | null> {
    const token = randomBytes(12).toString("hex");
    return (await this.redis.set(`${this.prefix}lock:${accountId}`, token, "PX", ttlMs, "NX")) === "OK" ? token : null;
  }

  async unlock(accountId: number, token: string): Promise<void> {
    await this.redis.eval(UNLOCK, 1, `${this.prefix}lock:${accountId}`, token);
  }

  /** When the next bid for this account may be made (epoch milliseconds); 0 if there is no restriction. */
  async nextSlotAt(accountId: number): Promise<number> {
    return Number((await this.redis.get(`${this.prefix}slot:${accountId}`)) ?? 0);
  }

  async setNextSlot(accountId: number, atMs: number): Promise<void> {
    // The key only needs to outlive the gap; an hour is more than any sensible interval.
    await this.redis.set(`${this.prefix}slot:${accountId}`, String(atMs), "PX", 3_600_000);
  }
}
