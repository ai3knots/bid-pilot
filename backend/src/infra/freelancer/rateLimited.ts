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

/** Wraps a reader so every call first takes a slot from the Redis budget for the token. */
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
    return this.inner.get<T>(path, params);
  }
}
