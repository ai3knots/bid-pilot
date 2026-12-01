import { failureMessage, type SkipCode } from "../../infra/freelancer/classify.js";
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
import type { AutobidService, ScheduleRunSummary } from "../autobid/index.js";
import type { AiProjectMatcher, ProfileLink } from "../profiles/index.js";
import { snapshotOf, type BidEvents, type BidSender, type BidsService, type SendResult } from "../bids/index.js";
import type { DecisionListener, WouldBidEvent } from "../ingest/index.js";
import { REASON, type MatchingService, type Reason } from "../matching/index.js";
import type { ClientFacts, ProjectFacts, ProjectsService } from "../projects/index.js";

/**
 * A retryable error (a 5xx, a network failure, a 429) is retried once, after a minute: two attempts in all, so at most one
 * retry. (FR-072 said three; it was cut to one on 2026-12-01 so a struggling send is not repeated.) "Too early" has its own,
 * longer allowance below.
 */
export const MAX_ATTEMPTS = 2;
/**
 * Freelancer's "too early" refusal (seen live 2026-11-30 on 13 to 18 s old projects, while bids on others of the same age
 * were accepted) is retried after a few seconds, once: two attempts in all (it was eight until 2026-12-01).
 */
export const MAX_EARLY_ATTEMPTS = 2;
const RETRY_DELAY_MS = 60_000;
const LOCK_TTL_MS = 120_000;
const LOCK_BUSY_DELAY_MS = 3_000;
/** A reservation still pending after this long was abandoned by a process that died. */
const STALE_PENDING_MS = 5 * 60_000;

export interface OrchestratorDeps {
  accounts: AccountsService;
  autobid: AutobidService;
  bids: BidsService;
  matching: MatchingService;
  projects: ProjectsService;
  /** Sends a reserved bid and records the outcome; shared with manual bidding. */
  sender: BidSender;
  kill: KillSwitch;
  coordinator: BidCoordinator;
  queue: BidQueuePort;
  audit: AuditService;
  /** Asks the AI whether a project fits one of the account's profiles, for accounts that switched that on. Optional. */
  matcher?: AiProjectMatcher;
  /** Where bid results are announced to the user's open pages. Optional. */
  events?: BidEvents;
  logger: Logger;
  maxProjectAgeSeconds: number;
  now?: () => Date;
  rng?: Rng;
}

const DONE: JobResult = { done: true };

/** The project types autobid bids on. Hourly bids are sent like the others; what Freelancer makes of them is not documented, see the pricing and planner notes. */
const BID_TYPES = ["fixed", "hourly"] as const;

/** The reason recorded on the evaluation when Freelancer refuses a bid for a reason that belongs to the project. */
function skipReason(code: SkipCode): Reason {
  if (code === "PROJECT_DELETED") return { code: REASON.PROJECT_DELETED, message: "Freelancer says the project was removed" };
  if (code === "PREFERRED_ONLY") return { code: REASON.PREFERRED_ONLY, message: "Freelancer refused the bid: only Preferred Freelancers can bid" };
  return { code: REASON.FREELANCER_REFUSED, message: `Freelancer refused the bid: ${failureMessage({ action: "skip", code }) ?? code}` };
}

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

  /** Enqueues the bid job if this account bids by itself, for fixed-price and hourly projects. Returns whether it was scheduled. */
  private async schedule(accountId: number, projectId: number, evaluationId: number, postedAt: Date): Promise<boolean> {
    const account = await this.d.accounts.findById(accountId);
    if (!account || account.status !== "active" || account.executionMode !== "auto") return false;
    const settings = await this.d.autobid.get(accountId);
    if (!settings.enabled) return false;
    const [project] = await this.d.projects.facts([projectId]);
    if (!project || !(BID_TYPES as readonly string[]).includes(project.type)) return false;
    if (await this.arrivedBeforeAutobid(accountId, project.firstSeenAt)) return false;

    const runAt = Math.max(this.now().getTime(), postedAt.getTime() + settings.delaySeconds * 1000);
    await this.d.queue.enqueue({ accountId, projectId, evaluationId }, runAt - this.now().getTime());
    await this.d.matching.setBidState(evaluationId, "scheduled", new Date(runAt));
    return true;
  }

  /**
   * Autobid only bids on projects that first reached BidPilot after it was turned on. Turning it on (or a schedule starting it)
   * never works through the matches that piled up while it was off, which would be bids on projects that are already crowded.
   */
  private async arrivedBeforeAutobid(accountId: number, firstSeenAt: Date): Promise<boolean> {
    const since = await this.d.autobid.enabledSince(accountId);
    return since !== null && firstSeenAt.getTime() < since.getTime();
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

    // AI project match (when the account switched it on): a project that fits none of the profiles is not bid on. A check that
    // could not be answered also stops the bid: failing closed is safer than bidding on a project nobody confirmed.
    const match = await this.aiMatch(account, project, evaluationId);
    if (match.stop) return DONE;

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

    // The profile the bid is linked to. When the account's AI project match answered, its answer wins, and "the general
    // profile" means no profile id at all. Otherwise the skills decide, steered by the skill the proposal is written around.
    const profile = match.decided ? match.profile : await this.d.bids.profileLinkFor(account.id, project, plan.skill.id);
    // Read now, not when the job was queued, so a change to the Sealed Bids setting during the autobid delay applies.
    const sealed = await this.d.bids.sealedFor(account.id);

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
      ...snapshotOf(project, client),
      source: "autobid",
      kind: plan.kind,
      amount: plan.amount,
      periodDays: plan.periodDays,
      description: plan.text,
      templateIds: plan.templateIds,
      ai: plan.ai,
      profile,
      sealed,
      priceSource: plan.priceSource,
      skill: plan.skill,
      aiFallback: plan.fallback?.reason ?? null,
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

    const sent = await this.d.sender.send(account, bid.id, {
      freelancerProjectId: project.freelancerProjectId,
      amount: plan.amount,
      periodDays: plan.periodDays,
      description: plan.text,
      profileId: profile?.freelancerProfileId ?? null,
      sealed,
    });
    if (sent.kind === "failed") return this.handleFailure(sent, account, project, evaluationId);

    await this.d.matching.setBidState(evaluationId, "done");
    const settings = await this.d.autobid.get(account.id);
    await this.d.coordinator.setNextSlot(account.id, this.now().getTime() + settings.intervalSeconds * 1000);
    if (plan.fallback) {
      logger.warn({ reason: plan.fallback.reason, detail: plan.fallback.detail, freelancerProjectId: project.freelancerProjectId }, "AI proposal fell back to templates");
    }
    await this.d.audit.record({
      accountId: account.id,
      action: sent.simulated ? "bid.simulated" : "bid.placed",
      details: {
        bidId: bid.id,
        source: "autobid",
        kind: plan.kind,
        freelancerProjectId: project.freelancerProjectId,
        amount: plan.amount,
        periodDays: plan.periodDays,
        ...(plan.fallback ? { aiFallback: plan.fallback.reason } : {}),
      },
    });
    await this.tellUser(account.id, { bidId: bid.id, freelancerProjectId: project.freelancerProjectId, title: project.title, status: sent.simulated ? "simulated" : "placed", source: "autobid", amount: plan.amount, currency: project.currencyCode });
    logger.info({ bidId: bid.id, freelancerProjectId: project.freelancerProjectId, simulated: sent.simulated }, sent.simulated ? "bid recorded (not sent: BIDS_LIVE is off)" : "bid placed");
    return DONE;
  }

  /**
   * The AI project match for one bid. `stop` means no bid is made now. When the check is off or cannot apply (no provider, no
   * profiles synced) the bid goes ahead, and the profiles page says so; the answer, when there is one, is audited.
   */
  private async aiMatch(account: AccountRecord, project: ProjectFacts, evaluationId: number): Promise<{ stop: true } | { stop: false; decided: boolean; profile: ProfileLink | null }> {
    if (!this.d.matcher) return { stop: false, decided: false, profile: null };
    const outcome = await this.d.matcher.evaluate(account.id, { title: project.title, description: project.description, skills: project.skills });
    switch (outcome.status) {
      case "inactive":
        return { stop: false, decided: false, profile: null };
      case "matched":
        return { stop: false, decided: true, profile: outcome.profile.kind === "sub" ? { freelancerProfileId: outcome.profile.freelancerProfileId, name: outcome.profile.name } : null };
      case "no_match":
        await this.d.matching.overrideSkip(evaluationId, [{ code: REASON.AI_NO_PROFILE_MATCH, message: "AI found no profile that fits this project" }]);
        await this.d.audit.record({ accountId: account.id, action: "bid.refused", details: { freelancerProjectId: project.freelancerProjectId, reason: "AI_NO_PROFILE_MATCH" } });
        return { stop: true };
      case "error":
        await this.d.matching.setBidState(evaluationId, "failed");
        await this.d.audit.record({ accountId: account.id, action: "bid.refused", details: { freelancerProjectId: project.freelancerProjectId, reason: `AI_MATCH_${outcome.reason}`, detail: outcome.detail } });
        this.d.logger.warn({ reason: outcome.reason }, "bid not made: the AI project match could not be answered");
        return { stop: true };
    }
  }

  /** Notifying the user is a courtesy: if it fails the bid stands and the failure is only logged. */
  private async tellUser(accountId: number, event: Parameters<BidEvents["bidResult"]>[1]): Promise<void> {
    await this.d.events?.bidResult(accountId, event).catch((err: unknown) => this.d.logger.warn({ err }, "could not publish a bid event"));
  }

  /** The send failed and the sender has already recorded it. Decides what it means for this job and this project. */
  private async handleFailure(sent: Extract<SendResult, { kind: "failed" }>, account: AccountRecord, project: ProjectFacts, evaluationId: number): Promise<JobResult> {
    const { failure, attempts } = sent;
    await this.d.autobid.refundPlaced(account.id); // the bid did not go out, so its slot is given back
    await this.d.sender.applyAccountPolicy(account, failure, project.freelancerProjectId);

    switch (failure.action) {
      case "skip":
        await this.d.matching.overrideSkip(evaluationId, [skipReason(failure.code)]);
        return DONE;
      case "already_bid":
        // The account already has a bid on this project (placed by hand, or by a send whose answer was lost). Nothing failed.
        await this.d.matching.setBidState(evaluationId, "done");
        return DONE;
      case "too_early":
        if (attempts >= MAX_EARLY_ATTEMPTS) {
          await this.d.matching.setBidState(evaluationId, "failed");
          await this.d.audit.record({ accountId: account.id, action: "bid.gave_up", details: { freelancerProjectId: project.freelancerProjectId, attempts, reason: "BID_TOO_EARLY" } });
          return DONE;
        }
        return { delayMs: failure.afterMs };
      case "stop_autobid":
        // applyAccountPolicy has switched autobidding off with the reason; the project resumes if it is switched on again while fresh.
        await this.d.matching.setBidState(evaluationId, "none");
        return DONE;
      case "invalid_bid":
        await this.d.matching.setBidState(evaluationId, "failed");
        this.d.logger.warn({ code: failure.code, freelancerProjectId: project.freelancerProjectId }, "Freelancer rejected what the bid contained");
        return DONE;
      case "retry":
        if (attempts >= MAX_ATTEMPTS) {
          await this.d.matching.setBidState(evaluationId, "failed");
          await this.d.audit.record({ accountId: account.id, action: "bid.gave_up", details: { freelancerProjectId: project.freelancerProjectId, attempts } });
          return DONE;
        }
        return { delayMs: failure.afterMs ?? RETRY_DELAY_MS };
      case "token_expired":
        await this.d.matching.setBidState(evaluationId, "none"); // resumes after a new token while the project is fresh
        return DONE;
      case "unrecognised":
        await this.d.matching.setBidState(evaluationId, "failed");
        return DONE;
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
    // A job queued in an earlier session survives a switch off and on; its project still arrived before the current session.
    if (await this.arrivedBeforeAutobid(account.id, project.firstSeenAt)) return { bidState: "none", note: "the project arrived before autobidding was turned on" };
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

    if (!(BID_TYPES as readonly string[]).includes(project.type)) return { bidState: "failed", note: `projects of type "${project.type}" are not bid on` };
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
  /** Starts the schedules that are due, for the accounts that can bid right now. Run by the ops worker just before `reconcile`. */
  async runSchedules(): Promise<ScheduleRunSummary> {
    const usable = new Map((await this.d.accounts.listActive()).map((a) => [a.id, a]));
    return this.d.autobid.runDueSchedules(usable);
  }

  async reconcile(): Promise<{ enqueued: number; abandoned: number; expiredLimits: number }> {
    const now = this.now();
    const since = new Date(now.getTime() - this.d.maxProjectAgeSeconds * 2000);
    // Per account: null when autobidding is off, else the moment it was turned on (or the epoch for settings that predate that).
    const sessionStart = new Map<number, Date | null>();
    let enqueued = 0;
    for (const due of await this.d.matching.dueForBidding(since)) {
      if (!sessionStart.has(due.accountId)) {
        const settings = await this.d.autobid.get(due.accountId);
        sessionStart.set(due.accountId, settings.enabled ? ((await this.d.autobid.enabledSince(due.accountId)) ?? new Date(0)) : null);
      }
      const start = sessionStart.get(due.accountId) ?? null;
      if (start === null || due.firstSeenAt.getTime() < start.getTime()) continue;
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
