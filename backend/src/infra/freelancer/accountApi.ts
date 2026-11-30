// What Freelancer itself says about the account's standing: how many bids it has left, the bid limit of its plan, whether the
// account is limited, and whether it is under a sanction.
//
// Verified live on 2026-11-30 with a personal token (Freelancer docs, Users // Authenticated Users, `GET /users/0.1/self/`):
//   - `balance_details` adds `account_balances.bids_remaining` (and the money balances, which BidPilot never reads),
//   - `membership_details` adds `membership_package` ({ name, bid_limit, bid_refresh_rate, ... }),
//   - `limited_account` adds `limited_account` (boolean) and `sanction_details` adds `user_sanctions` (a list),
//   - `bid_quality_details` answers 403 PERMISSION_DENIED for a personal token, so the bid-quality score cannot be read.
// All four allowed projections work in one call. Only the numbers and flags below are kept: no balances, no personal data.
import type { FreelancerReader } from "./reader.js";

export interface FlnStanding {
  /** Bids left on the plan right now, per Freelancer. Null when the response did not carry it. */
  bidsRemaining: number | null;
  /** The plan's bid limit per period. */
  bidLimit: number | null;
  /** The plan's name, for example "premier". */
  membership: string | null;
  /** Whether Freelancer has limited the account. Null when not reported. */
  limited: boolean | null;
  /** Entries in the account's sanction list; null when not reported. */
  sanctions: number | null;
}

/** The request: the projections that returned what we need for a personal token, and nothing broader. */
export const standingQuery = { membership_details: true, balance_details: true, limited_account: true, sanction_details: true } as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null);

/** Reads the body of the self call. Pure: the shape in, the standing out. Anything missing is null, never guessed. */
export function parseStanding(body: unknown): FlnStanding {
  const result = isRecord(body) && isRecord(body["result"]) ? body["result"] : {};
  const balances = isRecord(result["account_balances"]) ? result["account_balances"] : {};
  const plan = isRecord(result["membership_package"]) ? result["membership_package"] : {};
  const sanctions = result["user_sanctions"];
  return {
    bidsRemaining: count(balances["bids_remaining"]),
    bidLimit: count(plan["bid_limit"]),
    membership: typeof plan["name"] === "string" && plan["name"].trim() ? plan["name"].trim().slice(0, 60) : null,
    limited: typeof result["limited_account"] === "boolean" ? result["limited_account"] : null,
    sanctions: Array.isArray(sanctions) ? sanctions.length : null,
  };
}

export async function fetchStanding(reader: FreelancerReader): Promise<FlnStanding> {
  const res = await reader.get<unknown>("/api/users/0.1/self/", standingQuery);
  return parseStanding(res.body);
}
