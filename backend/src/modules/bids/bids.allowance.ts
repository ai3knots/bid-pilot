// The monthly bid allowance of the Freelancer plan (PRD FR-081). Pure.
//
// Freelancer reports the bids a plan has left (`account_balances.bids_remaining`, with `membership_package.bid_limit`; verified
// live 2026-11-30 with a personal token). BidPilot reads that every quarter of an hour and uses it while it is fresh. Until then,
// and whenever the read fails, it counts the bids it really placed in the current window. The real reset rule is not in the docs
// (calendar month or billing anniversary), so the reset day is a per-account setting for that local count.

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

/** The allowance as the API shows it: the figures and where they came from. */
export interface AllowanceView extends AllowanceStatus {
  /** "freelancer": read from the account on Freelancer (counts bids placed by hand too). "local": counted from BidPilot's own bids. */
  source: "freelancer" | "local";
  /** When Freelancer's figures were read, for source "freelancer". */
  syncedAt: string | null;
}

/** A standing read from Freelancer older than this is not trusted: the local count is used instead. */
export const STANDING_FRESH_MS = 2 * 3_600_000;

/**
 * Freelancer's own figures when they are fresh and complete, else the local count. `bidsRemaining` is authoritative (it includes
 * the bids a person placed on freelancer.com); the plan's limit comes from Freelancer too when it sent one.
 */
export function chooseAllowance(local: AllowanceStatus, standing: { bidsRemaining: number | null; bidLimit: number | null; syncedAt: Date } | null, now: Date): AllowanceView {
  if (standing && standing.bidsRemaining !== null && now.getTime() - standing.syncedAt.getTime() <= STANDING_FRESH_MS) {
    const limit = standing.bidLimit ?? local.limit;
    return {
      limit,
      used: limit === null ? local.used : Math.max(0, limit - standing.bidsRemaining),
      remaining: standing.bidsRemaining,
      windowStart: local.windowStart,
      source: "freelancer",
      syncedAt: standing.syncedAt.toISOString(),
    };
  }
  return { ...local, source: "local", syncedAt: null };
}
