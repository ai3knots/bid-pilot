/**
 * What a bid is, in one word, for the history. `status` alone cannot say: a bid Freelancer accepted (`placed`) may since have been
 * retracted by the bidder (`withdrawn`) or deleted along with its project (`vanished`).
 *
 *   placed     Freelancer accepted it and it still stands.
 *   simulated  recorded without sending (BIDS_LIVE was off).
 *   failed     refused or not sent; `reason` says why.
 *   pending    reserved and being sent.
 *   withdrawn  placed, then retracted by the bidder; it is still on Freelancer.
 *   vanished   placed, then gone from Freelancer's list (its project was deleted).
 */
export const BID_STATES = ["placed", "simulated", "failed", "pending", "withdrawn", "vanished"] as const;
export type BidState = (typeof BID_STATES)[number];

export type StoredStatus = "pending" | "placed" | "simulated" | "failed";
export type StoredSource = "autobid" | "quick" | "custom_ui" | "external";

/** Vanished wins over withdrawn: a bid that is gone cannot also be a live, retracted one. */
export const stateOf = (b: { status: StoredStatus; vanishedAt: Date | null; withdrawnAt: Date | null }): BidState => {
  if (b.status === "placed") {
    if (b.vanishedAt !== null) return "vanished";
    if (b.withdrawnAt !== null) return "withdrawn";
  }
  return b.status;
};

/** Who made the bid: autobid, a person through BidPilot, or a person directly on freelancer.com. */
export const BID_MODES = ["auto", "manual", "external"] as const;
export type BidMode = (typeof BID_MODES)[number];

export const SOURCES_OF_MODE: Readonly<Record<BidMode, readonly StoredSource[]>> = {
  auto: ["autobid"],
  manual: ["quick", "custom_ui"],
  external: ["external"],
};

/** What the history, its summary and the spreadsheet can be narrowed to. Dates apply to when the bid was made. */
export interface BidFilter {
  range?: { from: string; to: string; tz: string } | undefined;
  /** One state, or all of them when absent. */
  state?: BidState | undefined;
  mode?: BidMode | undefined;
  /** A word of the project title, or a Freelancer project number. */
  q?: string | undefined;
}
