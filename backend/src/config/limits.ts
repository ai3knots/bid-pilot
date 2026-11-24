// Freelancer's outbound limits as measured on 2026-11-23/24 (see Docs/BidPilot – API Findings.md), with headroom.
// Freelancer reports only the 60-second window in its headers, so the hourly counts are tracked here, in Redis.
// "Measured" is what the API allowed; "ours" is 80 percent of that, so a burst or a clock difference never reaches it.

export type RateBucket = "search_details" | "bids" | "list_bids" | "self";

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
  // The profile call. Measured: 1000 per hour.
  self: [{ windowSeconds: 3600, max: 800 }],
};
