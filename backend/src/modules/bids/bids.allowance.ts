// The monthly bid allowance of the Freelancer plan (PRD FR-081). Pure.
//
// Reading the remaining allowance through the API is not verified, so BidPilot counts the bids it really placed in
// the current window. The real reset rule is not in the docs (calendar month or billing anniversary), so the reset
// day is a per-account setting and the figure is meant to be reconciled with the account page.

/** Start of the current allowance window: the most recent occurrence of `resetDay` (1 to 28) at 00:00 UTC. */
export function allowanceWindowStart(now: Date, resetDay: number): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const thisMonth = Date.UTC(y, m, resetDay);
  return new Date(now.getTime() >= thisMonth ? thisMonth : Date.UTC(y, m - 1, resetDay));
}

export interface AllowanceStatus {
  /** Null when the account has no allowance configured, meaning no BidPilot-side limit. */
  limit: number | null;
  used: number;
  remaining: number | null;
  windowStart: string;
}

export function allowanceStatus(limit: number | null, used: number, windowStart: Date): AllowanceStatus {
  return { limit, used, remaining: limit === null ? null : Math.max(0, limit - used), windowStart: windowStart.toISOString() };
}
