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

/** A limit Freelancer published in a response header. */
export interface PublishedWindow {
  windowSeconds: number;
  max: number;
}

export interface RateBudgetOptions {
  /**
   * Learn from the limits Freelancer publishes (`RateLimit-Limit`). A published limit can only make a bucket stricter than the
   * configured one, never looser: the configured numbers were measured, and several endpoints share a bucket, so the lowest
   * published value wins. Off by default so a plain budget behaves exactly as configured.
   */
  learn?: boolean;
  /** Share of a published limit BidPilot uses; the rest is headroom for bursts and clock differences. */
  safety?: number;
  /** How long a published limit is remembered, in milliseconds, before a higher value may replace it. */
  rememberMs?: number;
  /** How long the effective limits are cached in this process, in milliseconds. */
  cacheMs?: number;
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

// Records a published limit for one window as "<max>:<time>". A lower value always wins; an equal one only refreshes the
// time; a higher one replaces the stored value only when that has not been confirmed for `ARGV[3]` milliseconds, so a limit
// that really was raised is eventually followed, while a bucket shared by endpoints with different limits keeps the stricter.
const OBSERVE = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local newv = tonumber(ARGV[2])
local cur = redis.call('HGET', KEYS[1], ARGV[1])
if cur then
  local c, at = string.match(cur, '^(%d+):(%d+)$')
  if c and tonumber(c) <= newv and (now - tonumber(at)) < tonumber(ARGV[3]) then
    if tonumber(c) == newv then redis.call('HSET', KEYS[1], ARGV[1], c .. ':' .. now) end
    return 0
  end
end
redis.call('HSET', KEYS[1], ARGV[1], newv .. ':' .. now)
redis.call('PEXPIRE', KEYS[1], 172800000)
return 1
`;

/**
 * Counts our own calls to Freelancer per token (subject) and bucket. Freelancer publishes its limits in each response, but not
 * how many of them this token has already used across processes, so the counting is done here, in Redis: every process
 * shares one count and a restart does not forget it. The published limits keep the configured ones honest.
 */
export class RateBudget {
  private readonly learn: boolean;
  private readonly safety: number;
  private readonly rememberMs: number;
  private readonly cacheMs: number;
  private readonly cache = new Map<RateBucket, { at: number; max: Map<number, number> }>();

  constructor(
    private readonly redis: Redis,
    private readonly limits: Record<RateBucket, readonly WindowLimit[]>,
    private readonly prefix = "bp:rate:",
    options: RateBudgetOptions = {},
  ) {
    this.learn = options.learn ?? false;
    this.safety = options.safety ?? 0.8;
    this.rememberMs = options.rememberMs ?? 6 * 3_600_000;
    this.cacheMs = options.cacheMs ?? 30_000;
  }

  async acquire(subject: string, bucket: RateBucket): Promise<AcquireResult> {
    const windows = await this.effective(bucket);
    const keys = windows.map((w) => this.key(subject, bucket, w));
    const args = windows.flatMap((w) => [String(w.windowSeconds * 1000), String(w.max)]);
    const reply = (await this.redis.eval(ACQUIRE, keys.length, ...keys, ...args, randomBytes(8).toString("hex"))) as [number, number];
    return { allowed: reply[0] === 1, retryAfterMs: Math.max(0, reply[1]) };
  }

  /**
   * Notes the limits Freelancer published for an endpoint of this bucket. Only windows the bucket already enforces are kept;
   * the next acquire uses the stricter of the configured and the published figure (times the safety share).
   */
  async observe(bucket: RateBucket, published: readonly PublishedWindow[]): Promise<void> {
    if (!this.learn || !published.length) return;
    const enforced = new Set(this.limits[bucket].map((w) => w.windowSeconds));
    for (const w of published) {
      if (!enforced.has(w.windowSeconds) || !(w.max > 0)) continue;
      await this.redis.eval(OBSERVE, 1, this.observedKey(bucket), String(w.windowSeconds), String(w.max), String(this.rememberMs));
    }
    this.cache.delete(bucket); // read again on the next acquire
  }

  /** The limits actually enforced for a bucket right now: the configured ones, tightened by what Freelancer published. */
  async effective(bucket: RateBucket): Promise<readonly WindowLimit[]> {
    const configured = this.limits[bucket];
    if (!this.learn) return configured;
    const published = await this.published(bucket);
    if (!published.size) return configured;
    return configured.map((w) => {
      const seen = published.get(w.windowSeconds);
      return seen === undefined ? w : { windowSeconds: w.windowSeconds, max: Math.max(1, Math.min(w.max, Math.floor(seen * this.safety))) };
    });
  }

  /** Current use of every window of a bucket, for dashboards and for the poller to slow down early. */
  async usage(subject: string, bucket: RateBucket): Promise<WindowUsage[]> {
    const [seconds, micros] = await this.redis.time();
    const now = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
    const windows = await this.effective(bucket);
    return Promise.all(
      windows.map(async (w) => {
        const key = this.key(subject, bucket, w);
        await this.redis.zremrangebyscore(key, "-inf", now - w.windowSeconds * 1000);
        return { windowSeconds: w.windowSeconds, used: await this.redis.zcard(key), max: w.max };
      }),
    );
  }

  private async published(bucket: RateBucket): Promise<Map<number, number>> {
    const cached = this.cache.get(bucket);
    if (cached && Date.now() - cached.at < this.cacheMs) return cached.max;
    const raw = await this.redis.hgetall(this.observedKey(bucket));
    const max = new Map<number, number>();
    for (const [window, value] of Object.entries(raw)) {
      const m = /^(\d+):\d+$/.exec(value);
      if (m && /^\d+$/.test(window)) max.set(Number(window), Number(m[1]));
    }
    this.cache.set(bucket, { at: Date.now(), max });
    return max;
  }

  private observedKey(bucket: RateBucket): string {
    return `${this.prefix}published:${bucket}`;
  }

  private key(subject: string, bucket: RateBucket, w: WindowLimit): string {
    return `${this.prefix}${subject}:${bucket}:${w.windowSeconds}`;
  }
}
