import { classifyBidError } from "../../infra/freelancer/classify.js";
import type { BidGateway } from "../../infra/freelancer/bidGateway.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import type { Logger } from "../../infra/logging/logger.js";
import type { BidJobData, BidQueuePort, JobResult } from "../../infra/queue/bidQueue.js";
import type { KillSwitch } from "../../infra/redis/killSwitch.js";
import type { BidCoordinator } from "../../infra/redis/bidCoordinator.js";
import { bindContext } from "../../shared/domain/context.js";
import type { Rng } from "../../shared/domain/random.js";
import { PreconditionFailedError, UpstreamError } from "../../shared/errors/appError.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { AutobidService } from "../autobid/index.js";
import type { BidsService } from "../bids/index.js";
import type { DecisionListener, WouldBidEvent } from "../ingest/index.js";
import { REASON, type MatchingService, type Reason } from "../matching/index.js";
import type { ClientFacts, ProjectFacts, ProjectsService } from "../projects/index.js";

/** FR-072: an early-bid or other retryable error is retried after a minute, at most three times in all. */
export const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60_000;
const LOCK_TTL_MS = 120_000;
const LOCK_BUSY_DELAY_MS = 3_000;
/** A reservation still pending after this long was abandoned by a process that died. */
const STALE_PENDING_MS = 5 * 60_000;
/** Unrecognised bid errors tolerated per hour before the account is stopped. */
const UNRECOGNISED_TOLERATED = 2;

interface AttemptLimiter {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

export interface OrchestratorDeps {
  accounts: AccountsService;
  autobid: AutobidService;
  bids: BidsService;
  matching: MatchingService;
  projects: ProjectsService;
  gateway: BidGateway;
  kill: KillSwitch;
  coordinator: BidCoordinator;
  queue: BidQueuePort;
  failures: AttemptLimiter;
  audit: AuditService;
  logger: Logger;
  maxProjectAgeSeconds: number;
  now?: () => Date;
  rng?: Rng;
}

const DONE: JobResult = { done: true };

/**
 * Turns "this project matches" into a bid, safely.
 *
 * Scheduling: a match on an account set to bid by itself becomes a delayed job at `posted + delay` (PRD FR-071).
 * Processing re-checks everything at the moment of bidding, because the world moves during the delay: the kill switch,
 * the account, the autobid limits, the plan's allowance, and the matching rules against the account's current settings.
 * Nothing is sent without a database reservation (one bid per account and project) and a counted autobid slot, and
 * every failure is classified into skip, retry, stop, or fail closed. With BIDS_LIVE off, the gateway is a recorder
 * and the whole path runs without sending anything.
 */
export class Orchestrator implements DecisionListener {
  private readonly now: () => Date;
  private readonly rng: Rng;

  constructor(private readonly d: OrchestratorDeps) {
    this.now = d.now ?? (() => new Date());
    this.rng = d.rng ?? Math.random;
  }

  // ---- scheduling ---------------------------------------------------------------------------------------------

  /** Called by the ingestor for every project that passed both matching stages. */
  async onWouldBid(events: readonly WouldBidEvent[]): Promise<void> {
    for (const e of events) {
      try {
        await this.schedule(e.accountId, e.projectId, e.evaluationId, e.postedAt);
      } catch (err) {
        // The decision is stored and the reconciler will pick it up; one failure must not drop the rest of the batch.
        this.d.logger.error({ err, accountId: e.accountId, projectId: e.freelancerProjectId }, "could not schedule a bid");
      }
    }
  }

  /** Enqueues the bid job if this account bids by itself, and only for fixed-price projects. Returns whether it was scheduled. */
  private async schedule(accountId: number, projectId: number, evaluationId: number, postedAt: Date): Promise<boolean> {
    const account = await this.d.accounts.findById(accountId);
    if (!account || account.status !== "active" || account.executionMode !== "auto") return false;
    const settings = await this.d.autobid.get(accountId);
    if (!settings.enabled) return false;
    const [project] = await this.d.projects.facts([projectId]);
    if (!project || project.type !== "fixed") return false; // hourly bids are unverified: manual only

    const runAt = Math.max(this.now().getTime(), postedAt.getTime() + settings.delaySeconds * 1000);
    await this.d.queue.enqueue({ accountId, projectId, evaluationId }, runAt - this.now().getTime());
    await this.d.matching.setBidState(evaluationId, "scheduled", new Date(runAt));
    return true;
  }

  // ---- processing ---------------------------------------------------------------------------------------------

  async process(job: BidJobData): Promise<JobResult> {
    bindContext({ accountId: job.accountId, projectId: job.projectId });
    const evaluation = await this.d.matching.findById(job.evaluationId);
    if (!evaluation || evaluation.decision !== "would_bid" || evaluation.bidState === "done") return DONE;
    const account = await this.d.accounts.findById(job.accountId);
    const [project] = await this.d.projects.facts([job.projectId]);
    if (!account || !project) return DONE;
    const client = await this.d.projects.clientOf(project.id);

    const refusal = await this.preflight(account, project, client);
    if (refusal) {
      await this.applyRefusal(evaluation.id, refusal);
      return DONE;
    }

    const token = await this.d.coordinator.tryLock(account.id, LOCK_TTL_MS);
    if (!token) return { delayMs: LOCK_BUSY_DELAY_MS }; // another bid for this account is in flight
    try {
      const gap = (await this.d.coordinator.nextSlotAt(account.id)) - this.now().getTime();
      if (gap > 0) return { delayMs: gap }; // too soon after the previous bid (PRD FR-073)
      return await this.bid(account, project, client, evaluation.id);
    } finally {
      await this.d.coordinator.unlock(account.id, token);
    }
  }

  private async bid(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, evaluationId: number): Promise<JobResult> {
    const { logger } = this.d;

    // Plan: proposal, price, period. One bid-info call; transient trouble is retried, anything else fails closed.
    let plan;
    try {
      plan = await this.d.bids.plan(account, project, client, this.rng);
    } catch (err) {
      if (err instanceof LocalRateLimitError) return { delayMs: Math.max(err.retryAfterMs, 5_000) };
      if (err instanceof UpstreamError && (err.details as { retryable?: boolean } | undefined)?.retryable) return { delayMs: RETRY_DELAY_MS };
      if (err instanceof PreconditionFailedError) {
        await this.d.matching.setBidState(evaluationId, "none"); // no usable token: resumes after a new token while the project is fresh
        return DONE;
      }
      throw err;
    }
    if (!plan.ok || !plan.quality.ok) {
      const reason = plan.ok ? "QUALITY_FAILED" : plan.reason;
      const detail = plan.ok ? plan.quality.issues.map((i) => i.code).join(", ") : plan.detail;
      await this.d.matching.setBidState(evaluationId, "failed");
      await this.d.audit.record({ accountId: account.id, action: "bid.refused", details: { freelancerProjectId: project.freelancerProjectId, reason, detail } });
      logger.warn({ reason, detail }, "bid not made: the plan was refused");
      return DONE;
    }

    // Reserve the one bid this account may have on the project. A duplicate (redelivery, or a manual bid) ends here.
    const bid = await this.d.bids.reserve({
      accountId: account.id,
      projectId: project.id,
      freelancerProjectId: project.freelancerProjectId,
      projectTitle: project.title,
      projectPostedAt: project.postedAt,
      currencyCode: project.currencyCode,
      budgetMin: project.budgetMin,
      budgetMax: project.budgetMax,
      avgBidAtBid: project.bidAvg,
      bidCountAtBid: project.bidCount,
      source: "autobid",
      kind: plan.kind,
      amount: plan.amount,
      periodDays: plan.periodDays,
      description: plan.text,
      templateIds: plan.templateIds,
    });
    if (!bid) {
      await this.d.matching.setBidState(evaluationId, "done");
      return DONE;
    }

    // Take a counted autobid slot atomically, before sending, so the limit can never be exceeded (PRD FR-075).
    const slot = await this.d.autobid.countPlaced(account.id);
    if (!slot.counted) {
      await this.d.bids.finish(bid.id, { status: "failed", errorCode: "LIMIT_REACHED" });
      await this.d.matching.setBidState(evaluationId, "none");
      return DONE;
    }

    // Last look at the kill switch, immediately before anything could leave the building.
    if ((await this.d.kill.status(account.id)).active) {
      await this.d.bids.finish(bid.id, { status: "failed", errorCode: "KILL_SWITCH" });
      await this.d.autobid.refundPlaced(account.id);
      await this.d.matching.setBidState(evaluationId, "none");
      return DONE;
    }

    const started = Date.now();
    try {
      const outcome = await this.d.gateway.place(account.id, {
        freelancerProjectId: project.freelancerProjectId,
        bidderId: account.freelancerUserId,
        amount: plan.amount,
        periodDays: plan.periodDays,
        description: plan.text,
      });
      const simulated = outcome.kind === "simulated";
      await this.d.bids.finish(bid.id, { status: simulated ? "simulated" : "placed", freelancerBidId: outcome.kind === "placed" ? outcome.freelancerBidId : null, placedAt: this.now() });
      await this.d.bids.addAttempt({ bidId: bid.id, durationMs: Date.now() - started, httpStatus: simulated ? null : 200, errorCode: null, retryable: false, outcome: simulated ? "simulated" : "success" });
      await this.d.matching.setBidState(evaluationId, "done");
      const settings = await this.d.autobid.get(account.id);
      await this.d.coordinator.setNextSlot(account.id, this.now().getTime() + settings.intervalSeconds * 1000);
      await this.d.audit.record({ accountId: account.id, action: simulated ? "bid.simulated" : "bid.placed", details: { bidId: bid.id, freelancerProjectId: project.freelancerProjectId, amount: plan.amount, periodDays: plan.periodDays } });
      logger.info({ bidId: bid.id, freelancerProjectId: project.freelancerProjectId, simulated }, simulated ? "bid recorded (not sent: BIDS_LIVE is off)" : "bid placed");
      return DONE;
    } catch (err) {
      return this.handleFailure(err, account, project, bid.id, evaluationId, Date.now() - started);
    }
  }

  /** Decides what a failed send means. Anything not recognised fails closed. */
  private async handleFailure(err: unknown, account: AccountRecord, project: ProjectFacts, bidId: number, evaluationId: number, durationMs: number): Promise<JobResult> {
    const failure = classifyBidError(err);
    const status = (err as { status?: number | null }).status ?? null;
    const attempt = (outcome: "retry" | "skip" | "failed", code: string | null, retryable: boolean) => this.d.bids.addAttempt({ bidId, durationMs, httpStatus: status, errorCode: code, retryable, outcome });
    await this.d.autobid.refundPlaced(account.id); // the bid did not go out, so its slot is given back

    switch (failure.action) {
      case "skip": {
        await this.d.bids.finish(bidId, { status: "failed", errorCode: failure.code });
        await attempt("skip", failure.code, false);
        await this.d.matching.overrideSkip(evaluationId, [{ code: REASON.PREFERRED_ONLY, message: "Freelancer refused the bid: only Preferred Freelancers can bid" }]);
        return DONE;
      }
      case "retry": {
        await this.d.bids.finish(bidId, { status: "failed", errorCode: "RETRY" });
        const attempts = await attempt("retry", "RETRY", true);
        if (attempts >= MAX_ATTEMPTS) {
          await this.d.matching.setBidState(evaluationId, "failed");
          await this.d.audit.record({ accountId: account.id, action: "bid.gave_up", details: { freelancerProjectId: project.freelancerProjectId, attempts } });
          return DONE;
        }
        return { delayMs: failure.afterMs ?? RETRY_DELAY_MS };
      }
      case "token_expired": {
        await this.d.bids.finish(bidId, { status: "failed", errorCode: "TOKEN_EXPIRED" });
        await attempt("failed", "TOKEN_EXPIRED", false);
        await this.d.accounts.markTokenExpired(account.id, "Freelancer answered 401 to a bid");
        await this.d.matching.setBidState(evaluationId, "none");
        return DONE;
      }
      case "unrecognised": {
        await this.d.bids.finish(bidId, { status: "failed", errorCode: `UNRECOGNISED:${failure.code}` });
        await attempt("failed", failure.code, false);
        await this.d.matching.setBidState(evaluationId, "failed");
        await this.d.audit.record({ accountId: account.id, action: "bid.unrecognised_error", details: { code: failure.code, freelancerProjectId: project.freelancerProjectId } });
        // A restriction we cannot recognise is the one thing that could hurt the account: stop after a repeat.
        const seen = await this.d.failures.hit("bid-unrecognised", String(account.id), UNRECOGNISED_TOLERATED, 3600);
        if (!seen.allowed) {
          await this.d.autobid.stop(account.id, `repeated unrecognised bid errors (last: ${failure.code})`);
          await this.d.accounts.restrict(account.id, `repeated unrecognised bid errors (last: ${failure.code})`);
        }
        return DONE;
      }
    }
  }

  /** Everything that must still be true at the moment of bidding. Returns why not, or null to go ahead. */
  private async preflight(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null): Promise<Refusal | null> {
    const now = this.now();
    const kill = await this.d.kill.status(account.id);
    if (kill.active) return { bidState: "none", note: `kill switch (${kill.scope})` };
    if (account.status !== "active" || account.executionMode !== "auto") return { bidState: "none", note: "account is not set to bid by itself" };

    const settings = await this.d.autobid.get(account.id);
    if (!settings.enabled) return { bidState: "none", note: "autobidding is off" };
    if (settings.timeLimitUntil && new Date(settings.timeLimitUntil).getTime() <= now.getTime()) {
      await this.d.autobid.stop(account.id, "time limit reached");
      return { bidState: "none", note: "time limit reached" };
    }
    if (settings.bidsLimit !== null && settings.bidsPlaced >= settings.bidsLimit) {
      await this.d.autobid.stop(account.id, "bids limit reached");
      return { bidState: "none", note: "bids limit reached" };
    }
    const allowance = await this.d.bids.allowance(account);
    if (allowance.remaining === 0) {
      await this.d.autobid.stop(account.id, "monthly bid allowance used up");
      return { bidState: "none", note: "monthly bid allowance used up" };
    }

    if (project.type !== "fixed") return { bidState: "failed", note: "hourly projects are not bid on automatically" };
    const tooOldMs = (this.d.maxProjectAgeSeconds * 2 + settings.delaySeconds) * 1000;
    if (now.getTime() - project.postedAt.getTime() > tooOldMs) {
      return { bidState: "failed", reasons: [{ code: REASON.TOO_OLD, message: "the project got too old before the bid could be made" }], note: "project too old" };
    }

    const reasons = await this.d.matching.recheck(account.id, project, client, now);
    if (reasons.length) return { bidState: "failed", reasons, note: "no longer matches the account's settings" };

    const existing = await this.d.bids.findForProject(account.id, project.freelancerProjectId);
    if (existing && existing.status !== "failed") return { bidState: "done", note: "already bid on this project" };
    return null;
  }

  private async applyRefusal(evaluationId: number, r: Refusal): Promise<void> {
    this.d.logger.info({ note: r.note }, "bid job ended without a bid");
    if (r.reasons) await this.d.matching.overrideSkip(evaluationId, r.reasons);
    else await this.d.matching.setBidState(evaluationId, r.bidState);
  }

  // ---- reconciliation -----------------------------------------------------------------------------------------

  /**
   * Repairs what a crash or a Redis loss can leave behind: matched projects with no job get one (adding is idempotent), a
   * reservation abandoned mid-send is closed, and autobid time limits that passed are switched off (PRD FR-074).
   * PostgreSQL is the truth; this makes the queue match it.
   */
  async reconcile(): Promise<{ enqueued: number; abandoned: number; expiredLimits: number }> {
    const now = this.now();
    const since = new Date(now.getTime() - this.d.maxProjectAgeSeconds * 2000);
    const enabled = new Map<number, boolean>();
    let enqueued = 0;
    for (const due of await this.d.matching.dueForBidding(since)) {
      if (!enabled.has(due.accountId)) enabled.set(due.accountId, (await this.d.autobid.get(due.accountId)).enabled);
      if (!enabled.get(due.accountId)) continue;
      if (await this.schedule(due.accountId, due.projectId, due.evaluationId, due.postedAt)) enqueued++;
    }

    let abandoned = 0;
    for (const bid of await this.d.bids.stalePending(new Date(now.getTime() - STALE_PENDING_MS))) {
      // Never sent: the process died between reserving and recording. Closing it as failed frees the project for a retry,
      // and the live gateway checks for an existing bid before it posts, so a retry cannot double up.
      await this.d.bids.finish(bid.id, { status: "failed", errorCode: "INTERRUPTED" });
      await this.d.autobid.refundPlaced(bid.accountId);
      abandoned++;
    }

    return { enqueued, abandoned, expiredLimits: await this.d.autobid.expireTimeLimits() };
  }
}

interface Refusal {
  bidState: "none" | "done" | "failed";
  reasons?: Reason[];
  note: string;
}
