import type { BidGateway, NdaOutcome, NdaSignature } from "../../infra/freelancer/bidGateway.js";
import { classifyBidError, failureCode, failureMessage, type BidFailure } from "../../infra/freelancer/classify.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { AutobidService } from "../autobid/index.js";
import type { BidsService } from "./bids.service.js";

interface AttemptLimiter {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

/** Unrecognised bid errors tolerated per account per hour before the account is stopped. */
export const UNRECOGNISED_TOLERATED = 2;

export interface SendRequest {
  freelancerProjectId: number;
  amount: number;
  periodDays: number;
  description: string;
  /** The Freelancer profile the bid is linked to, if any. */
  profileId?: number | null | undefined;
  /** Send the bid as a sealed bid. Only ever true when the account's Sealed Bids setting is on. */
  sealed?: boolean | undefined;
}

export type SendResult =
  | { kind: "sent"; simulated: boolean; freelancerBidId: number | null; /** Present when sealing was asked for and the bid really went out: whether Freelancer confirmed it sealed. */ sealed?: boolean }
  | { kind: "failed"; failure: BidFailure; attempts: number };

const errorCodeOf = failureCode;

/** How a failure shows in the attempt history. */
const outcomeOf = (f: BidFailure): "skip" | "retry" | "failed" => {
  switch (f.action) {
    case "skip":
    case "already_bid":
      return "skip";
    case "retry":
    case "too_early":
      return "retry";
    default:
      return "failed";
  }
};

/**
 * The one place a reserved bid is actually sent and its outcome recorded, for autobid and manual bids alike. It writes
 * the attempt, settles the bid (placed, simulated or failed with a reason) and tells the caller what happened. What to
 * do next (retry later, tell the user, skip the project) is the caller's policy; what an unrecognised refusal means for
 * the account is not, so that lives here (`applyAccountPolicy`).
 */
export class BidSender {
  private readonly now: () => Date;
  constructor(
    private readonly gateway: BidGateway,
    private readonly bids: BidsService,
    private readonly accounts: AccountsService,
    private readonly autobid: AutobidService,
    private readonly failures: AttemptLimiter,
    private readonly audit: AuditService,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  /** Passes a signature a person asked for to Freelancer (or to the recorder while bids are simulated). */
  signNda(accountId: number, signature: NdaSignature): Promise<NdaOutcome> {
    return this.gateway.signNda(accountId, signature);
  }

  async send(account: AccountRecord, bidId: number, request: SendRequest): Promise<SendResult> {
    const started = Date.now();
    try {
      const outcome = await this.gateway.place(account.id, { ...request, bidderId: account.freelancerUserId });
      const simulated = outcome.kind === "simulated";
      const freelancerBidId = outcome.kind === "placed" ? outcome.freelancerBidId : null;
      const seal = outcome.kind === "placed" ? outcome.seal : undefined;
      // `bids.sealed` was reserved as what was asked for; for a bid that really went out it becomes what Freelancer confirmed.
      await this.bids.finish(bidId, { status: simulated ? "simulated" : "placed", freelancerBidId, placedAt: this.now(), ...(seal ? { sealed: seal.sealed } : {}) });
      await this.bids.addAttempt({ bidId, durationMs: Date.now() - started, httpStatus: simulated ? null : 200, errorCode: null, retryable: false, outcome: simulated ? "simulated" : "success" });
      if (seal && !seal.sealed) await this.audit.record({ accountId: account.id, action: "bid.seal_failed", details: { bidId, freelancerProjectId: request.freelancerProjectId, error: seal.error ?? "unknown" } });
      return { kind: "sent", simulated, freelancerBidId, ...(seal ? { sealed: seal.sealed } : {}) };
    } catch (err) {
      const failure = classifyBidError(err); // rethrows anything that is not a Freelancer answer: that is a bug
      const status = (err as { status?: number | null }).status ?? null;
      const code = errorCodeOf(failure);
      await this.bids.finish(bidId, { status: "failed", errorCode: code });
      const attempts = await this.bids.addAttempt({
        bidId,
        durationMs: Date.now() - started,
        httpStatus: status,
        errorCode: failure.action === "unrecognised" ? failure.code : code,
        retryable: failure.action === "retry" || failure.action === "too_early",
        outcome: outcomeOf(failure),
      });
      return { kind: "failed", failure, attempts };
    }
  }

  /**
   * What a failure means for the account, whoever made the bid. A 401 means the token is dead. A refusal that is about the
   * account (no bids left, restricted, unverified email) turns autobidding off with the reason, at once, because Freelancer
   * said so in plain words. A refusal nobody has seen before could be the start of a restriction, so after a repeat the
   * account is stopped: failing closed protects it. A refusal about one project, or about what we sent, never counts.
   */
  async applyAccountPolicy(account: AccountRecord, failure: BidFailure, freelancerProjectId: number): Promise<void> {
    if (failure.action === "token_expired") {
      await this.accounts.markTokenExpired(account.id, "Freelancer answered 401 to a bid");
      return;
    }
    if (failure.action === "stop_autobid") {
      const reason = failureMessage(failure) ?? failure.code;
      await this.audit.record({ accountId: account.id, action: "bid.account_stopped", details: { code: failure.code, freelancerProjectId } });
      await this.autobid.stop(account.id, reason);
      if (failure.restrict) await this.accounts.restrict(account.id, reason);
      return;
    }
    if (failure.action === "invalid_bid") {
      // Our proposal or price was refused, which is a bug or a template to fix, not a sign about the account.
      await this.audit.record({ accountId: account.id, action: "bid.rejected_content", details: { code: failure.code, freelancerProjectId } });
      return;
    }
    if (failure.action !== "unrecognised") return;
    await this.audit.record({ accountId: account.id, action: "bid.unrecognised_error", details: { code: failure.code, freelancerProjectId } });
    const seen = await this.failures.hit("bid-unrecognised", String(account.id), UNRECOGNISED_TOLERATED, 3600);
    if (!seen.allowed) {
      const reason = `repeated unrecognised bid errors (last: ${failure.code})`;
      await this.autobid.stop(account.id, reason);
      await this.accounts.restrict(account.id, reason);
    }
  }
}
