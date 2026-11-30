import type { RateBucket } from "../../config/limits.js";
import type { RateBudget } from "../redis/rateBudget.js";
import { FlnError, type FlnResponse, type FreelancerReader, type QueryParams } from "./reader.js";

/** Raised before any request is sent, when our own budget for a bucket is used up. Safe to retry later. */
export class LocalRateLimitError extends FlnError {
  constructor(
    readonly bucket: RateBucket,
    readonly retryAfterMs: number,
  ) {
    super(`local rate budget for "${bucket}" is used up; retry in ${Math.ceil(retryAfterMs / 1000)}s`, { errorCode: "LOCAL_RATE_LIMIT", retryable: true });
    this.name = "LocalRateLimitError";
  }
}

/** Which of Freelancer's rate-limit buckets a request path counts against (measured, see config/limits.ts). */
export function bucketForPath(path: string): RateBucket {
  // The sub-profiles call is rare (a button) and its own limit is unmeasured, so it shares the profile call's bucket rather
  // than the poller's.
  if (/\/users\/0\.1\/(self|profiles)\/?$/.test(path)) return "self";
  if (/\/projects\/0\.1\/(jobs\/search|categories)\/?$/.test(path)) return "catalog";
  if (/\/bidinfo\/?$/.test(path)) return "bids";
  if (/\/projects\/0\.1\/bids\/?$/.test(path)) return "list_bids";
  return "search_details"; // search, project details, and anything unknown: the strictest shared bucket
}

/**
 * Wraps a reader so every call first takes a slot from the Redis budget for the token, and every answer reports the limits
 * Freelancer published in its headers back to the budget, so a limit that shrinks is respected without a redeploy.
 */
export class RateLimitedReader implements FreelancerReader {
  constructor(
    private readonly inner: FreelancerReader,
    private readonly budget: RateBudget,
    private readonly subject: string,
  ) {}

  async get<T = unknown>(path: string, params?: QueryParams): Promise<FlnResponse<T>> {
    const bucket = bucketForPath(path);
    const slot = await this.budget.acquire(this.subject, bucket);
    if (!slot.allowed) throw new LocalRateLimitError(bucket, slot.retryAfterMs);
    const res = await this.inner.get<T>(path, params);
    // Learning from the headers is a courtesy: failing to record them must never fail the call that already succeeded.
    await this.budget.observe(bucket, res.rateLimit.windows ?? []).catch(() => undefined);
    return res;
  }
}

/**
 * Remembers the lowest `RateLimit-Remaining` seen across every call that went through it, so a poll can report the headroom of
 * all its calls (search, details) and not only of the last one.
 */
export class RateTrackingReader implements FreelancerReader {
  lowestRemaining: number | null = null;
  constructor(private readonly inner: FreelancerReader) {}

  async get<T = unknown>(path: string, params?: QueryParams): Promise<FlnResponse<T>> {
    const res = await this.inner.get<T>(path, params);
    const left = res.rateLimit.remaining;
    if (left !== null && (this.lowestRemaining === null || left < this.lowestRemaining)) this.lowestRemaining = left;
    return res;
  }
}
