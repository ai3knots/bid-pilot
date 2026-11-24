import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";

const RENEW = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/**
 * A lease that lets exactly one process run a singleton job (the poller), with a standby taking over if the holder
 * dies. The holder's token is random, so a process can only renew or release its own lease, never another's.
 */
export class LeaderLock {
  private readonly token = randomBytes(16).toString("hex");

  constructor(
    private readonly redis: Redis,
    private readonly name: string,
    private readonly ttlMs: number,
    private readonly prefix = "bp:lock:",
  ) {}

  /** True if this process holds the lease after the call (it takes it when free, renews it when already held). */
  async acquireOrRenew(): Promise<boolean> {
    const key = this.prefix + this.name;
    const taken = await this.redis.set(key, this.token, "PX", this.ttlMs, "NX");
    if (taken === "OK") return true;
    return (await this.redis.eval(RENEW, 1, key, this.token, String(this.ttlMs))) === 1;
  }

  async release(): Promise<void> {
    await this.redis.eval(RELEASE, 1, this.prefix + this.name, this.token);
  }
}
