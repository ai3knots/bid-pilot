// The only code that can place a bid on Freelancer. Everything else in BidPilot is read-only.
//
// Two implementations behind one port:
//   RecordingBidGateway  makes no network call at all. It is the default, and what runs unless BIDS_LIVE is "true".
//   LiveBidGateway       POSTs to Freelancer. The container builds it only when BIDS_LIVE is "true".
// The orchestrator talks to the port, so the whole pipeline is exercised end to end without ever sending a real bid.
import type { RateBucket } from "../../config/limits.js";
import type { RateBudget } from "../redis/rateBudget.js";
import { freelancerFetch } from "./http.js";
import { LocalRateLimitError } from "./rateLimited.js";
import { FlnError, parseRateLimitWindows } from "./reader.js";

export interface BidRequest {
  freelancerProjectId: number;
  /** The Freelancer user id of the account that bids. */
  bidderId: number;
  amount: number;
  periodDays: number;
  description: string;
  /** The Freelancer profile to bid with. Sent as `profile_id` only when set. Verified live 2026-11-26: Freelancer accepts it on creation and the stored bid keeps it. */
  profileId?: number | null | undefined;
  /**
   * Send the bid sealed (the amount is hidden from other bidders). Sent as `sealed: true` and left out otherwise. NOT in the
   * documented request schema (project_id, bidder_id, amount, period, milestone_percentage, description, profile_id). Freelancer
   * accepts the field without an error; whether the bid really comes out sealed has varied (verified live 2026-11-30: two bids
   * sent this way are sealed and two others are open), so what Freelancer reports back is the truth, not this flag. The docs
   * price sealing as a bid upgrade (`GET /projects/0.1/bids/fees/`, `bid_sealed_price`).
   */
  sealed?: boolean | undefined;
}

export type BidOutcome = { kind: "placed"; freelancerBidId: number | null } | { kind: "simulated" };

export interface BidGateway {
  /** Throws FlnError when Freelancer refuses or cannot be reached. Never returns "placed" unless Freelancer accepted the bid. */
  place(accountId: number, bid: BidRequest): Promise<BidOutcome>;
}

export class RecordingBidGateway implements BidGateway {
  /** Everything that would have been sent. Tests read this to prove what the pipeline decided. */
  readonly recorded: { accountId: number; bid: BidRequest }[] = [];

  place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    this.recorded.push({ accountId, bid });
    return Promise.resolve({ kind: "simulated" });
  }
}

export interface LiveBidGatewayOptions {
  baseUrl: string;
  /** Supplies the account's token only at the moment of sending; it is never kept. */
  tokenFor: (accountId: number) => Promise<string>;
  budget: RateBudget;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Places a bid with `POST /api/projects/0.1/bids/` (verified 2026-11-24: project_id, bidder_id, amount, period,
 * milestone_percentage 100, description; `profile_id` verified 2026-11-26, `sealed` see BidRequest). Before sending it asks
 * Freelancer whether this account already has a bid on the project, so a retry after a timeout that actually succeeded
 * finds the bid instead of placing a second one. Needs the `basic` and `fln:project_manage` scopes (both calls).
 */
export class LiveBidGateway implements BidGateway {
  readonly #fetch: typeof fetch;
  constructor(private readonly options: LiveBidGatewayOptions) {
    this.#fetch = options.fetchImpl ?? freelancerFetch;
  }

  async place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    const token = await this.options.tokenFor(accountId);
    const subject = `account:${accountId}`;

    const listSlot = await this.options.budget.acquire(subject, "list_bids");
    if (!listSlot.allowed) throw new LocalRateLimitError("list_bids", listSlot.retryAfterMs);
    const existing = await this.request(token, "GET", `/api/projects/0.1/bids/?projects%5B%5D=${bid.freelancerProjectId}&bidders%5B%5D=${bid.bidderId}&limit=1`, "list_bids");
    const found = (existing as { result?: { bids?: { id?: unknown }[] } } | null)?.result?.bids?.[0]?.id;
    if (typeof found === "number") return { kind: "placed", freelancerBidId: found };

    const slot = await this.options.budget.acquire(subject, "bids");
    if (!slot.allowed) throw new LocalRateLimitError("bids", slot.retryAfterMs);
    const created = await this.request(
      token,
      "POST",
      "/api/projects/0.1/bids/",
      "bids",
      {
        project_id: bid.freelancerProjectId,
        bidder_id: bid.bidderId,
        amount: bid.amount,
        period: bid.periodDays,
        milestone_percentage: 100,
        description: bid.description,
        ...(bid.profileId ? { profile_id: bid.profileId } : {}),
        ...(bid.sealed === true ? { sealed: true } : {}),
      },
    );
    const id = (created as { result?: { id?: unknown } } | null)?.result?.id;
    return { kind: "placed", freelancerBidId: typeof id === "number" ? id : null };
  }

  /** Errors carry the status and the API's own error fields only: never the token, the URL or the request body. */
  private async request(token: string, method: "GET" | "POST", path: string, bucket: RateBucket, json?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#fetch(new URL(path, this.options.baseUrl), {
        method,
        headers: { "freelancer-oauth-v1": token, ...(json === undefined ? {} : { "content-type": "application/json" }) },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
    } catch (e) {
      const err = e as { cause?: { code?: string }; name?: string };
      throw new FlnError(`network error (${err.cause?.code ?? err.name ?? "unknown"})`, { retryable: true });
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* non-JSON body */
    }
    // The limits Freelancer publishes keep our budget honest; recording them must never change the outcome of the call.
    await this.options.budget.observe(bucket, parseRateLimitWindows(res.headers.get("ratelimit-limit"))).catch(() => undefined);
    if (!res.ok) {
      const b = (body ?? {}) as { error_code?: unknown; message?: unknown };
      const errorCode = typeof b.error_code === "string" ? b.error_code : null;
      throw new FlnError(`HTTP ${res.status}${errorCode ? ` ${errorCode}` : ""}`, {
        status: res.status,
        errorCode,
        retryable: res.status === 429 || res.status >= 500,
        fatal: res.status === 401,
      });
    }
    return body;
  }
}
