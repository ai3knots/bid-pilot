import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import type { Logger } from "../../infra/logging/logger.js";
import type { BidCoordinator } from "../../infra/redis/bidCoordinator.js";
import type { IdempotencyStore } from "../../infra/redis/idempotency.js";
import { bindContext } from "../../shared/domain/context.js";
import type { Rng } from "../../shared/domain/random.js";
import { classifyBidError, failureMessage } from "../../infra/freelancer/classify.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import { AppError, ConflictError, PreconditionFailedError, RateLimitedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AccountRecord } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { MatchingService } from "../matching/index.js";
import type { ProjectsService } from "../projects/index.js";
import { checkProposalQuality } from "../proposals/index.js";
import type { BidPlanner, ProposalMode } from "./bids.planner.js";
import type { BidSender } from "./bids.sender.js";
import type { BidsService } from "./bids.service.js";
import { snapshotOf, type AiUsage, type BidEvents, type BidPriceSource, type BidSource, type BidView, type NdaResult, type NdaSigner } from "./bids.types.js";

const LOCK_TTL_MS = 120_000;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;

export interface ManualBidInput {
  /** A skill link: build the proposal around this project skill. */
  skillId?: number | undefined;
  /** Customize: the price, in the project's currency. Left out, the account's pricing rules decide. */
  amount?: number | undefined;
  periodDays?: number | undefined;
  /** Customize: the proposal text as edited. Left out, it is generated (by AI or from the account's templates). */
  text?: string | undefined;
  /** Which kind of proposal to generate: "auto" (the account's rules decide, the default), "ai" or "basic". */
  mode?: ProposalMode | undefined;
  /** Sign NDA and bid: sign the project's NDA with these details first. `accept` is the person's own agreement. */
  nda?: (NdaSigner & { accept: true }) | undefined;
}

export interface ManualBidResult {
  bid: BidView;
  /** True while BIDS_LIVE is off: the bid was recorded but nothing was sent to Freelancer. */
  simulated: boolean;
  /** True when this answers a repeated request with the same Idempotency-Key. */
  replayed: boolean;
  /** What happened to the NDA, when signing was asked for. */
  nda?: NdaResult | undefined;
}

export interface ManualBidDeps {
  bids: BidsService;
  planner: BidPlanner;
  projects: ProjectsService;
  matching: MatchingService;
  sender: BidSender;
  coordinator: BidCoordinator;
  idempotency: IdempotencyStore;
  audit: AuditService;
  logger: Logger;
  events?: BidEvents;
  rng?: Rng;
}

/**
 * Place Bid, the skill links and Customize (PRD section 3.14). A person is making the decision, so some automatic rules
 * do not apply (the kill switch and the bid delay and spacing govern automation, and manual bids never count against
 * the autobid limit, FR-078). The rules that protect the account and the data still do: one bid per project (FR-140),
 * the plan's monthly allowance, the range Freelancer allows, and one bid in flight per account. The same sender records
 * the outcome and applies the same account policy as autobid.
 *
 * Only here can a project's NDA be signed, and only when the person sends their details with `accept: true`. Everything
 * that can refuse a bid (the checks above, the proposal, the price) runs before the signature, so an NDA is not signed for
 * a bid that was never going to be sent.
 */
export class ManualBidService {
  private readonly rng: Rng;
  constructor(private readonly d: ManualBidDeps) {
    this.rng = d.rng ?? Math.random;
  }

  async place(userId: number, account: AccountRecord, projectId: number, input: ManualBidInput, idempotencyKey?: string): Promise<ManualBidResult> {
    bindContext({ accountId: account.id, projectId });
    if (account.status === "token_expired") throw new PreconditionFailedError("The account's token has expired. Enter a new token first.", { code: "TOKEN_EXPIRED" });
    if (account.status === "restricted") throw new PreconditionFailedError("This account was stopped after a Freelancer restriction. Review it before bidding.", { code: "RESTRICTED" });

    const scope = `bid:${account.id}`;
    if (idempotencyKey) {
      const seen = await this.d.idempotency.begin(scope, idempotencyKey);
      if (seen.state === "inflight") throw new ConflictError("This request is already being processed.", { code: "IN_PROGRESS" });
      if (seen.state === "done") return { bid: await this.d.bids.getView(Number(seen.value)), simulated: false, replayed: true };
    }
    try {
      const result = await this.placeOnce(userId, account, projectId, input);
      if (idempotencyKey) await this.d.idempotency.complete(scope, idempotencyKey, String(result.bid.id));
      return result;
    } catch (err) {
      if (idempotencyKey) await this.d.idempotency.abort(scope, idempotencyKey);
      throw err;
    }
  }

  private async placeOnce(userId: number, account: AccountRecord, projectId: number, input: ManualBidInput): Promise<ManualBidResult> {
    const project = await this.d.projects.get(projectId);
    if (project.type !== "fixed" && project.type !== "hourly") throw new PreconditionFailedError(`Projects of type "${project.type}" cannot be bid on.`, { code: "TYPE_NOT_SUPPORTED" });

    if (input.nda) {
      const client = await this.d.projects.clientOf(project.id);
      if (project.upgrades["NDA"] !== true && client?.upgrades["NDA"] !== true) throw new PreconditionFailedError("This project does not ask for an NDA, so nothing was signed.", { code: "NOT_AN_NDA_PROJECT" });
    }

    const existing = await this.d.bids.findForProject(account.id, project.freelancerProjectId);
    if (existing && existing.status !== "failed") throw new ConflictError("You have already bid on this project.", { code: "BID_EXISTS" });

    const allowance = await this.d.bids.allowance(account);
    if (allowance.remaining === 0) throw new PreconditionFailedError("The plan's monthly bid allowance is used up.", { code: "ALLOWANCE_USED" });

    const lock = await this.d.coordinator.tryLock(account.id, LOCK_TTL_MS);
    if (!lock) throw new ConflictError("Another bid for this account is being placed. Try again in a moment.", { code: "BID_IN_FLIGHT" });
    try {
      return await this.build(userId, account, project.id, input);
    } finally {
      await this.d.coordinator.unlock(account.id, lock);
    }
  }

  private async build(userId: number, account: AccountRecord, projectId: number, input: ManualBidInput): Promise<ManualBidResult> {
    const project = await this.d.projects.get(projectId);
    const client = await this.d.projects.clientOf(projectId);

    let bidInfo;
    try {
      bidInfo = await this.d.planner.readBidInfo(account, project);
    } catch (err) {
      if (err instanceof LocalRateLimitError) throw new RateLimitedError("BidPilot is close to Freelancer's rate limit. Try again shortly.", Math.ceil(err.retryAfterMs / 1000));
      throw err;
    }

    // What to send: generated from templates unless the user wrote the text; priced by the rules unless the user set a price.
    let text = input.text;
    let templateIds: number[] = [];
    let kind: "ai" | "basic" = "basic"; // a person's own text is never marked as AI
    let ai: AiUsage | undefined;
    let amount = input.amount;
    let periodDays = input.periodDays;
    let focusSkillId = input.skillId; // the skill the proposal is written around: it steers which profile the bid is linked to
    let focusSkill: { id: number; name: string } | null = null; // the same skill with its name, kept on the bid
    let priceSource: BidPriceSource | null = input.amount !== undefined ? "manual" : null; // what set the price: the person, or the rules
    let aiFallback: string | null = null;
    if (text === undefined) {
      const plan = await this.d.planner.plan(account, project, client, this.rng, { ...(input.skillId !== undefined ? { skillId: input.skillId } : {}), ...(input.mode ? { mode: input.mode } : {}), bidInfo });
      if (!plan.ok) throw new PreconditionFailedError(`A proposal could not be built: ${plan.detail}`, { code: plan.reason, detail: plan.detail });
      if (!plan.quality.ok) throw new PreconditionFailedError("The generated proposal did not pass the quality check.", { code: "QUALITY_FAILED", issues: plan.quality.issues });
      text = plan.text;
      templateIds = plan.templateIds;
      kind = plan.kind;
      ai = plan.ai;
      focusSkillId = plan.skill.id;
      focusSkill = plan.skill;
      aiFallback = plan.fallback?.reason ?? null;
      priceSource ??= plan.priceSource;
      amount ??= plan.amount;
      periodDays ??= plan.periodDays;
    } else {
      // The user's own words: only guard against the mistakes a person cannot see (an empty text, a stray placeholder).
      const check = checkProposalQuality(text, { minWords: 1, maxWords: 1000, allowedLinks: text.match(URL_PATTERN) ?? [], recentBids: [] });
      if (!check.ok) throw new ValidationError(check.issues.map((i) => ({ path: "text", message: i.message })));
      if (amount === undefined || periodDays === undefined) {
        const quote = await this.d.planner.quote(account, project, bidInfo, this.rng, input.skillId);
        if ("ok" in quote) throw new PreconditionFailedError(`A price could not be worked out: ${quote.detail}`, { code: quote.reason });
        priceSource ??= quote.priceSource;
        amount ??= quote.amount;
        periodDays ??= quote.periodDays;
      }
    }

    if (amount < bidInfo.minimum || amount > bidInfo.maximum) {
      throw new ValidationError([{ path: "amount", message: `must be between ${bidInfo.minimum} and ${bidInfo.maximum} ${project.currencyCode} (the range Freelancer allows for this project)` }]);
    }

    const source: BidSource = input.text !== undefined ? "custom_ui" : "quick";
    const profile = await this.d.bids.profileLinkFor(account.id, project, focusSkillId);
    const sealed = await this.d.bids.sealedFor(account.id);
    const nda = input.nda ? await this.signNda(userId, account, project.freelancerProjectId, input.nda) : undefined;
    const reserved = await this.d.bids.reserve({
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
      source,
      kind,
      amount,
      periodDays,
      description: text,
      templateIds,
      ai,
      profile,
      sealed,
      priceSource,
      skill: focusSkill,
      aiFallback,
    });
    if (!reserved) throw new ConflictError("You have already bid on this project.", { code: "BID_EXISTS" });

    const sent = await this.d.sender.send(account, reserved.id, { freelancerProjectId: project.freelancerProjectId, amount, periodDays, description: text, profileId: profile?.freelancerProfileId ?? null, sealed });
    if (sent.kind === "failed") {
      // Protecting the account must not hide the answer the person is waiting for: if the policy itself fails, say so in the
      // log and still tell them what Freelancer said.
      await this.d.sender.applyAccountPolicy(account, sent.failure, project.freelancerProjectId).catch((err: unknown) => this.d.logger.error({ err, accountId: account.id }, "could not apply the account policy after a failed bid"));
      try {
        this.fail(sent.failure);
      } catch (err) {
        // The person must know the agreement now stands even though the bid does not.
        if (err instanceof AppError && (nda === "signed" || nda === "already_signed")) err.message = `The NDA is signed, but the bid was not placed. ${err.message}`;
        throw err;
      }
    }
    if (sent.kind !== "sent") throw new Error("unreachable"); // `fail` always throws

    const evaluation = await this.d.matching.find(account.id, project.id);
    if (evaluation) await this.d.matching.setBidState(evaluation.id, "done");
    await this.d.audit.record({
      actorUserId: userId,
      accountId: account.id,
      action: sent.simulated ? "bid.simulated" : "bid.placed",
      details: { bidId: reserved.id, source, manual: true, freelancerProjectId: project.freelancerProjectId, amount, periodDays },
    });
    await this.d.events?.bidResult(account.id, { bidId: reserved.id, freelancerProjectId: project.freelancerProjectId, title: project.title, status: sent.simulated ? "simulated" : "placed", source, amount, currency: project.currencyCode }).catch(() => undefined);
    return { bid: await this.d.bids.getView(reserved.id), simulated: sent.simulated, replayed: false, ...(nda ? { nda } : {}) };
  }

  /**
   * Signs the NDA and keeps the details for next time. The audit log gets the project and the outcome, never the details.
   * Any failure ends the request before a bid is reserved or sent.
   */
  private async signNda(userId: number, account: AccountRecord, freelancerProjectId: number, input: NdaSigner & { accept: true }): Promise<NdaResult> {
    const signer: NdaSigner = { fullName: input.fullName, address: input.address, city: input.city, state: input.state, phone: input.phone, country: input.country };
    let outcome: NdaResult;
    try {
      outcome = (await this.d.sender.signNda(account.id, { freelancerProjectId, ...signer })).kind;
    } catch (err) {
      if (err instanceof LocalRateLimitError) throw new RateLimitedError("BidPilot is close to Freelancer's rate limit. Nothing was signed and no bid was placed; try again shortly.", Math.ceil(err.retryAfterMs / 1000));
      if (!(err instanceof FlnError)) throw err;
      await this.d.audit.record({ actorUserId: userId, accountId: account.id, action: "nda.sign_failed", details: { freelancerProjectId, error: err.errorCode ?? (err.status === null ? "NETWORK" : `HTTP ${err.status}`) } });
      if (err.status === 401) {
        await this.d.sender.applyAccountPolicy(account, classifyBidError(err), freelancerProjectId);
        throw new PreconditionFailedError("Freelancer no longer accepts this account's token. Enter a new token.", { code: "TOKEN_EXPIRED" });
      }
      if (err.status === null || err.status >= 500) throw new UpstreamError("Freelancer did not confirm the signature, so it is not known whether the NDA was signed. No bid was placed. Trying again is safe: an NDA already signed is accepted.", { code: "NDA_SIGN_UNCONFIRMED", retryable: true });
      throw new PreconditionFailedError(`Freelancer did not sign the NDA (${err.errorCode ?? `HTTP ${err.status}`}). No bid was placed.`, { code: "NDA_SIGN_FAILED", freelancerCode: err.errorCode });
    }
    await this.d.bids.saveNdaSigner(account.id, signer);
    await this.d.audit.record({ actorUserId: userId, accountId: account.id, action: outcome === "simulated" ? "nda.simulated" : "nda.signed", details: { freelancerProjectId, outcome } });
    return outcome;
  }

  /** What the person is told when Freelancer says no. Messages say what happened and what to do, never internals. */
  private fail(failure: Extract<Awaited<ReturnType<BidSender["send"]>>, { kind: "failed" }>["failure"]): never {
    switch (failure.action) {
      case "skip":
      case "stop_autobid":
      case "invalid_bid":
        // A documented refusal: the sentence says what Freelancer said and what to do.
        throw new PreconditionFailedError(failureMessage(failure) ?? failure.code, { code: failure.code });
      case "already_bid":
        throw new PreconditionFailedError(failureMessage(failure) ?? "The account already has a bid on this project.", { code: "DUPLICATE_BID" });
      case "too_early":
        throw new PreconditionFailedError(failureMessage(failure) ?? "It is too early to bid on this project.", { code: "BID_TOO_EARLY" });
      case "token_expired":
        throw new PreconditionFailedError("Freelancer no longer accepts this account's token. Enter a new token.", { code: "TOKEN_EXPIRED" });
      case "retry":
        if (failure.afterMs !== null) throw new RateLimitedError("BidPilot is close to Freelancer's rate limit. Nothing was sent; try again shortly.", Math.ceil(failure.afterMs / 1000));
        throw new UpstreamError("Freelancer could not be reached. Nothing was sent; you can try again.", { code: "TRANSIENT", retryable: true });
      case "unrecognised":
        throw new UpstreamError("Freelancer refused this bid for a reason BidPilot does not recognise. It has been recorded.", { code: "REFUSED", freelancerCode: failure.code });
    }
  }
}
