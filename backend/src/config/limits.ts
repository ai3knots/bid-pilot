// Freelancer's outbound limits as measured on 2026-11-23/24 (see Docs/BidPilot – API Findings.md), with headroom.
// Freelancer publishes every window in `RateLimit-Limit` (for example "200, 200;window=60, 1000;window=3600", verified live
// 2026-11-30) but not how much of it a token has used across processes, so the calls are counted here, in Redis. The RateBudget
// also reads the published limits from every response and uses the stricter of the two, so a limit that shrinks is respected.
// "Measured" is what the API allowed; "ours" is 80 percent of that, so a burst or a clock difference never reaches it.

export type RateBucket = "search_details" | "bids" | "list_bids" | "self" | "catalog";

export interface WindowLimit {
  windowSeconds: number;
  max: number;
}

export const FLN_RATE_LIMITS: Record<RateBucket, readonly WindowLimit[]> = {
  // Search and project details share one bucket. Measured: 200 per minute and 1000 per hour.
  search_details: [
    { windowSeconds: 60, max: 160 },
    { windowSeconds: 3600, max: 800 },
  ],
  // Bid info and bid creation share one bucket. Measured: 500 per hour.
  bids: [{ windowSeconds: 3600, max: 400 }],
  // Listing bids. Measured: 400 per minute and 2000 per hour.
  list_bids: [
    { windowSeconds: 60, max: 320 },
    { windowSeconds: 3600, max: 1600 },
  ],
  // Searching Freelancer's list of skills for the "add an excluded skill" type-ahead. NOT measured: this is our own cap, set low
  // and kept apart from "search_details" so a person typing cannot use up what the poller needs (it is cached for an hour too).
  catalog: [
    { windowSeconds: 60, max: 20 },
    { windowSeconds: 3600, max: 100 },
  ],
  // The profile call. Measured: 1000 per hour.
  self: [{ windowSeconds: 3600, max: 800 }],
};
