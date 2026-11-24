import { randomBytes } from "node:crypto";
import type { Redis } from "ioredis";
import type { RateBucket, WindowLimit } from "../../config/limits.js";

export interface AcquireResult {
  allowed: boolean;
  /** When denied: milliseconds until the oldest call leaves the window that is full. */
  retryAfterMs: number;
}

export interface WindowUsage {
  windowSeconds: number;
  used: number;
  max: number;
}

// Sliding-window log over every window of a bucket, checked and recorded atomically. Time comes from Redis (TIME), so
// every process agrees on "now". A call is recorded in all windows or in none.
const ACQUIRE = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local n = #KEYS
for i = 1, n do
  local windowMs = tonumber(ARGV[(i - 1) * 2 + 1])
  local max = tonumber(ARGV[(i - 1) * 2 + 2])
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now - windowMs)
  if redis.call('ZCARD', KEYS[i]) >= max then
    local oldest = redis.call('ZRANGE', KEYS[i], 0, 0, 'WITHSCORES')
    return {0, tonumber(oldest[2]) + windowMs - now}
  end
end
local member = ARGV[n * 2 + 1]
for i = 1, n do
  local windowMs = tonumber(ARGV[(i - 1) * 2 + 1])
  redis.call('ZADD', KEYS[i], now, member .. ':' .. i)
  redis.call('PEXPIRE', KEYS[i], windowMs + 1000)
end
return {1, 0}
`;

/**
 * Counts our own calls to Freelancer per token (subject) and bucket, because Freelancer shows only the 60-second window
 * and the hourly allowance is otherwise invisible. State is in Redis so every process shares one count and a restart
 * does not forget it.
 */
export class RateBudget {
  constructor(
    private readonly redis: Redis,
    private readonly limits: Record<RateBucket, readonly WindowLimit[]>,
    private readonly prefix = "bp:rate:",
  ) {}

  async acquire(subject: string, bucket: RateBucket): Promise<AcquireResult> {
    const windows = this.limits[bucket];
    const keys = windows.map((w) => this.key(subject, bucket, w));
    const args = windows.flatMap((w) => [String(w.windowSeconds * 1000), String(w.max)]);
    const reply = (await this.redis.eval(ACQUIRE, keys.length, ...keys, ...args, randomBytes(8).toString("hex"))) as [number, number];
    return { allowed: reply[0] === 1, retryAfterMs: Math.max(0, reply[1]) };
  }

  /** Current use of every window of a bucket, for dashboards and for the poller to slow down early. */
  async usage(subject: string, bucket: RateBucket): Promise<WindowUsage[]> {
    const [seconds, micros] = await this.redis.time();
    const now = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
    return Promise.all(
      this.limits[bucket].map(async (w) => {
        const key = this.key(subject, bucket, w);
        await this.redis.zremrangebyscore(key, "-inf", now - w.windowSeconds * 1000);
        return { windowSeconds: w.windowSeconds, used: await this.redis.zcard(key), max: w.max };
      }),
    );
  }

  private key(subject: string, bucket: RateBucket, w: WindowLimit): string {
    return `${this.prefix}${subject}:${bucket}:${w.windowSeconds}`;
  }
}
