// The only code that can place a bid, or sign a project's NDA, on Freelancer. Everything else in BidPilot is read-only.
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
   * Seal the bid (the amount is hidden from other bidders). Done in two steps, because Freelancer ignores a `sealed` field on
   * creation (verified live 2026-12-01: none of 46 bids created with `sealed: true` came out sealed, while the 18 sealed bids on the
   * account were all placed by hand on the website): the bid is created, then sealed with `PUT /projects/0.1/bids/{id}/` and a
   * form body `action=seal` (verified live 2026-12-01: HTTP 200 `{"status":"success"}` and the bid then read back `sealed: true`,
   * amount and period unchanged). That action is not in Freelancer's documentation, which lists accept, deny, retract, highlight and
   * sponsor for the bid owner. Freelancer priced it at 0 USD (`GET /projects/0.1/bids/fees/`: `bid_sealed_price` 0, highlight 1).
   */
  sealed?: boolean | undefined;
}

/**
 * What the gateway did. `seal` is present only when sealing was asked for: `sealed` is whether Freelancer confirmed it (the seal
 * call answered 200, or the bid was already sealed), and `error` says why not. A bid that could not be sealed is still placed.
 */
export type BidOutcome = { kind: "placed"; freelancerBidId: number | null; seal?: { sealed: boolean; error?: string } } | { kind: "simulated" };

/** What a person gives to sign a project's NDA in the account's name: the fields of Freelancer's `sign_nda` action. */
export interface NdaSignature {
  freelancerProjectId: number;
  fullName: string;
  address: string;
  city: string;
  state: string;
  phone: string;
  country: string;
}

export type NdaOutcome = { kind: "signed" } | { kind: "already_signed" } | { kind: "simulated" };

export interface BidGateway {
  /** Throws FlnError when Freelancer refuses or cannot be reached. Never returns "placed" unless Freelancer accepted the bid. */
  place(accountId: number, bid: BidRequest): Promise<BidOutcome>;
  /** Signs a project's NDA: a legal agreement, so only ever on a person's explicit request. Throws FlnError like `place`. */
  signNda(accountId: number, signature: NdaSignature): Promise<NdaOutcome>;
}

export class RecordingBidGateway implements BidGateway {
  /** Everything that would have been sent. Tests read this to prove what the pipeline decided. */
  readonly recorded: { accountId: number; bid: BidRequest }[] = [];
  /** Every NDA that would have been signed. */
  readonly signed: { accountId: number; signature: NdaSignature }[] = [];

  place(accountId: number, bid: BidRequest): Promise<BidOutcome> {
    this.recorded.push({ accountId, bid });
    return Promise.resolve({ kind: "simulated" });
  }

  signNda(accountId: number, signature: NdaSignature): Promise<NdaOutcome> {
    this.signed.push({ accountId, signature });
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
    const first = (existing as { result?: { bids?: { id?: unknown; sealed?: unknown }[] } } | null)?.result?.bids?.[0];
    const found = first?.id;
    if (typeof found === "number") {
      // A retry after a lost answer: the bid exists. If sealing was asked for and it is still open, seal it now.
      const seal = bid.sealed === true ? await this.seal(token, subject, found, first?.sealed === true) : undefined;
      return { kind: "placed", freelancerBidId: found, ...(seal ? { seal } : {}) };
    }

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
      },
    );
    const result = (created as { result?: { id?: unknown; sealed?: unknown } } | null)?.result;
    const id = typeof result?.id === "number" ? result.id : null;
    // The bid is placed from here on. Sealing it is a second call that must never turn a placed bid into a failed one.
    const seal = bid.sealed === true ? (id === null ? { sealed: false, error: "NO_BID_ID" } : await this.seal(token, subject, id, result?.sealed === true)) : undefined;
    return { kind: "placed", freelancerBidId: id, ...(seal ? { seal } : {}) };
  }

  /**
   * `PUT /projects/0.1/projects/{id}/` with `action: "sign_nda"` and the signer's details, as Freelancer documents it (scope
   * `fln:project_manage`). Not yet run against the live service. An NDA already signed counts as done.
   */
  async signNda(accountId: number, s: NdaSignature): Promise<NdaOutcome> {
    const token = await this.options.tokenFor(accountId);
    const slot = await this.options.budget.acquire(`account:${accountId}`, "bids");
    if (!slot.allowed) throw new LocalRateLimitError("bids", slot.retryAfterMs);
    try {
      await this.request(token, "PUT", `/api/projects/0.1/projects/${s.freelancerProjectId}/`, "bids", {
        project_id: s.freelancerProjectId,
        action: "sign_nda",
        fullname: s.fullName,
        address: s.address,
        city: s.city,
        state: s.state,
        phone: s.phone,
        country: s.country,
      });
    } catch (err) {
      if (err instanceof FlnError && err.errorCode === "ProjectExceptionCodes.PROJECT_NDA_ALREADY_SIGNED") return { kind: "already_signed" };
      throw err;
    }
    return { kind: "signed" };
  }

  /** Seals one placed bid. Never throws: the bid stands whatever happens here. */
  private async seal(token: string, subject: string, bidId: number, alreadySealed: boolean): Promise<{ sealed: boolean; error?: string }> {
    if (alreadySealed) return { sealed: true };
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const slot = await this.options.budget.acquire(subject, "bids");
        if (!slot.allowed) return { sealed: false, error: "LOCAL_RATE_LIMIT" };
        try {
          await this.request(token, "PUT", `/api/projects/0.1/bids/${bidId}/`, "bids", undefined, "action=seal");
          return { sealed: true };
        } catch (err) {
          if (!(err instanceof FlnError)) throw err;
          // A call that never reached Freelancer is tried once more; anything it answered is final.
          if (err.status === null && attempt === 1) continue;
          return { sealed: false, error: err.status === null ? err.message : `HTTP ${err.status}${err.errorCode ? ` ${err.errorCode}` : ""}` };
        }
      }
    } catch {
      /* the budget store or something unforeseen failed: the bid is placed all the same */
    }
    return { sealed: false, error: "UNEXPECTED" };
  }

  /** Errors carry the status and the API's own error fields only: never the token, the URL or the request body. */
  private async request(token: string, method: "GET" | "POST" | "PUT", path: string, bucket: RateBucket, json?: unknown, form?: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#fetch(new URL(path, this.options.baseUrl), {
        method,
        headers: { "freelancer-oauth-v1": token, ...(json === undefined ? {} : { "content-type": "application/json" }), ...(form === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }) },
        ...(json === undefined ? (form === undefined ? {} : { body: form }) : { body: JSON.stringify(json) }),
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
