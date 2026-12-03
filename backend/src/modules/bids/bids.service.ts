import type { Db } from "../../infra/db/client.js";
import { describeErrorCode } from "../../infra/freelancer/classify.js";
import { numericToNumber } from "../../shared/domain/money.js";
import type { Rng } from "../../shared/domain/random.js";
import { toXlsx } from "../../infra/files/xlsx.js";
import { addDays, dateIn, datesBetween } from "../../shared/domain/timezone.js";
import { NotFoundError, PreconditionFailedError } from "../../shared/errors/appError.js";
import { decodeKeyset, encodeKeyset } from "../../shared/http/cursor.js";
import type { AccountRecord } from "../accounts/index.js";
import type { AuditService } from "../audit/index.js";
import type { EvaluationRow, MatchingService } from "../matching/index.js";
import type { ProfileLink, ProfileLinker } from "../profiles/index.js";
import { projectLink, type ClientFacts, type ProjectFacts, type ProjectsService } from "../projects/index.js";
import { allowanceStatus, allowanceWindowStart, chooseAllowance, type AllowanceView } from "./bids.allowance.js";
import { EXPORT_HEADERS, EXPORT_WIDTHS, exportRows } from "./bids.export.js";
import type { BidPlanner, ProposalMode } from "./bids.planner.js";
import type { BidsRepository, DayStats } from "./bids.repository.js";
import { stateOf, type BidFilter } from "./bids.state.js";
import { sourceLabel, type BidDetail, type BidPlan, type BidPlanRefusal, type BidRecord, type BidSettings, type BidSettingsPatch, type BidStats, type BidSummary, type BidView, type DateRange, type NdaSigner, type NewBid } from "./bids.types.js";

/** The most bids one spreadsheet holds. */
export const EXPORT_MAX_ROWS = 5000;

/** What Freelancer last said about an account's plan, kept by the accounts module and bound in by the container. */
export interface StandingSource {
  standingOf(accountId: number): Promise<{ bidsRemaining: number | null; bidLimit: number | null; syncedAt: Date } | null>;
}

const toView = (b: BidRecord): BidView => {
  const at = b.placedAt ?? b.createdAt;
  const hasClient = b.clientCountry !== null || b.clientCity !== null || b.clientRating !== null || b.clientReviewCount !== null;
  return {
    id: b.id,
    freelancerProjectId: b.freelancerProjectId,
    title: b.projectTitle,
    postedAt: b.projectPostedAt.toISOString(),
    source: b.source,
    label: sourceLabel(b.source),
    kind: b.kind,
    amount: numericToNumber(b.amount) ?? 0,
    currency: b.currencyCode,
    periodDays: b.periodDays,
    status: b.status,
    freelancerBidId: b.freelancerBidId,
    errorCode: b.errorCode,
    createdAt: b.createdAt.toISOString(),
    placedAt: b.placedAt?.toISOString() ?? null,
    secondsAfterPosting: Math.max(0, Math.round((at.getTime() - b.projectPostedAt.getTime()) / 1000)),
    budget: { min: numericToNumber(b.budgetMin), max: numericToNumber(b.budgetMax) },
    avgBidAtBid: numericToNumber(b.avgBidAtBid),
    bidCountAtBid: b.bidCountAtBid,
    projectType: b.projectType,
    summary: b.projectSummary,
    skills: b.projectSkills,
    seoUrl: b.projectSeoUrl,
    link: projectLink(b.projectSeoUrl),
    periodUnit: (b.projectType ?? "").toLowerCase() === "hourly" ? "hr_week" : "days",
    client: hasClient
      ? {
          country: b.clientCountry,
          city: b.clientCity,
          rating: numericToNumber(b.clientRating),
          reviewCount: b.clientReviewCount,
        }
      : null,
    sealed: b.sealed,
    aiModel: b.aiModel,
    profile: b.freelancerProfileId !== null && b.profileName !== null ? { freelancerProfileId: b.freelancerProfileId, name: b.profileName } : null,
    vanishedAt: b.vanishedAt?.toISOString() ?? null,
    withdrawnAt: b.withdrawnAt?.toISOString() ?? null,
    state: stateOf(b),
    reason: b.status === "failed" ? describeErrorCode(b.errorCode) : null,
    priceSource: b.priceSource,
    skill: b.skillId !== null && b.skillName !== null ? { id: b.skillId, name: b.skillName } : null,
    aiFallback: b.aiFallback,
  };
};

export interface Preview {
  project: ProjectFacts;
  client: ClientFacts | null;
  evaluation: EvaluationRow | null;
  /** Always false: a preview never sends anything. */
  sent: false;
  plan: BidPlan | BidPlanRefusal;
  alreadyBid: boolean;
  /** The Freelancer profile a bid on this project would be linked to, or null (no sub-profile covers its skills). */
  profile: ProfileLink | null;
  /** Whether a bid made now would be sent sealed (the account's setting). */
  sealed: boolean;
}

export class BidsService {
  private readonly now: () => Date;
  constructor(
    private readonly db: Db,
    private readonly repo: BidsRepository,
    private readonly planner: BidPlanner,
    private readonly projects: ProjectsService,
    private readonly matching: MatchingService,
    private readonly audit: AuditService,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  getSettings(accountId: number): Promise<BidSettings> {
    return this.repo.getSettings(this.db, accountId);
  }

  /** Changes only the settings that are given; the others keep their value. */
  async updateSettings(actorUserId: number, accountId: number, patch: BidSettingsPatch): Promise<BidSettings> {
    const current = await this.getSettings(accountId);
    await this.repo.saveSettings(this.db, accountId, { sealedBids: patch.sealedBids ?? current.sealedBids, aiOnly: patch.aiOnly ?? current.aiOnly });
    await this.audit.record({
      actorUserId,
      accountId,
      action: "bid_settings.updated",
      details: { ...(patch.sealedBids === undefined ? {} : { sealedBids: patch.sealedBids }), ...(patch.aiOnly === undefined ? {} : { aiOnly: patch.aiOnly }) },
    });
    return this.getSettings(accountId);
  }

  ndaSigner(accountId: number): Promise<NdaSigner | null> {
    return this.repo.getNdaSigner(this.db, accountId);
  }

  saveNdaSigner(accountId: number, signer: NdaSigner): Promise<void> {
    return this.repo.saveNdaSigner(this.db, accountId, signer);
  }

  /** Whether a bid made now is sent sealed. Read at the moment of bidding, so a change made during an autobid delay applies. */
  async sealedFor(accountId: number): Promise<boolean> {
    return (await this.getSettings(accountId)).sealedBids;
  }

  private linker: ProfileLinker | undefined;

  /** Bound once by the container: the profiles module needs nothing from bids, so bids reaches it through this interface. */
  bindProfiles(linker: ProfileLinker): void {
    this.linker = linker;
  }

  /**
   * The profile a bid on this project is linked to by its skills (see `pickProfileLink`): a sub-profile that has the focus
   * skill, then the one covering most of the project's skills, then the first by name. `focusSkillId` is the skill the
   * proposal is written around, when there is one.
   */
  profileLinkFor(accountId: number, project: Pick<ProjectFacts, "skills">, focusSkillId?: number): Promise<ProfileLink | null> {
    return this.linker ? this.linker.linkFor(accountId, project.skills.map((s) => s.id), focusSkillId) : Promise.resolve(null);
  }

  /**
   * What BidPilot would bid on a stored project: proposal, price, period, the allowed range and the quality verdict.
   * Read-only: it makes one bid-info call to Freelancer and writes nothing.
   */
  async preview(account: AccountRecord, projectId: number, opts: { skillId?: number; mode?: ProposalMode } = {}): Promise<Preview> {
    const project = await this.projects.get(projectId);
    const [client, evaluation, existing] = await Promise.all([
      this.projects.clientOf(project.id),
      this.matching.find(account.id, project.id),
      this.repo.find(this.db, account.id, project.freelancerProjectId),
    ]);
    const plan = await this.planner.plan(account, project, client, Math.random, opts);
    const focusSkillId = plan.ok ? plan.skill.id : opts.skillId;
    const [profile, sealed] = await Promise.all([this.profileLinkFor(account.id, project, focusSkillId), this.sealedFor(account.id)]);
    return { project, client, evaluation, sent: false, plan, alreadyBid: existing !== null && existing.status !== "failed", profile, sealed };
  }

  /** The bid history, newest first. `total` counts every bid under the filter (not just this page). */
  async history(accountId: number, opts: { limit: number; cursor?: string | undefined; filter?: BidFilter | undefined }): Promise<{ items: BidView[]; nextCursor: string | null; total: number }> {
    const after = opts.cursor ? decodeKeyset(opts.cursor) : undefined;
    const filter = opts.filter ?? {};
    const [rows, total] = await Promise.all([this.repo.list(this.db, accountId, opts.limit, after ? { createdAt: after.at, id: after.id } : undefined, filter), this.repo.count(this.db, accountId, filter)]);
    const page = rows.slice(0, opts.limit);
    const last = page.at(-1);
    return { items: page.map(toView), nextCursor: rows.length > opts.limit && last ? encodeKeyset(last.createdAt, last.id) : null, total };
  }

  /** The numbers above the history: bids per state, how many were sealed or written by AI, and the average amount per currency. Follows every filter but the state. */
  summary(accountId: number, filter: BidFilter = {}): Promise<BidSummary> {
    return this.repo.summary(this.db, accountId, filter);
  }

  /**
   * The bids made on some calendar dates as a spreadsheet, optionally narrowed like the history. Times are in the person's time
   * zone. Without a `state` it holds the bids that were sent (placed, simulated, withdrawn or gone), as it always has; `state: "all"`
   * adds the failed and pending ones. A range with more bids than a sheet should hold is refused rather than cut short.
   */
  async exportSpreadsheet(accountId: number, filter: BidFilter & { range: DateRange }, state: BidFilter["state"] | "all" | undefined): Promise<{ bytes: Buffer; rows: number }> {
    const narrowed = { ...filter, state: state === "all" ? undefined : state };
    const rows = await this.repo.listForExport(this.db, accountId, narrowed, EXPORT_MAX_ROWS, state === undefined);
    if (rows.length > EXPORT_MAX_ROWS) {
      throw new PreconditionFailedError(`That range has more than ${EXPORT_MAX_ROWS} bids. Choose a shorter range.`, { code: "TOO_MANY_ROWS", limit: EXPORT_MAX_ROWS });
    }
    return { bytes: await toXlsx(EXPORT_HEADERS, exportRows(rows, filter.range.tz), EXPORT_WIDTHS), rows: rows.length };
  }

  /** One of the account's bids in full. Another account's bid answers 404, like a bid that does not exist. */
  async detail(accountId: number, id: number): Promise<BidDetail> {
    const bid = await this.repo.findById(this.db, id);
    if (!bid || bid.accountId !== accountId) throw new NotFoundError("Bid not found");
    const attempts = await this.repo.attemptsOf(this.db, bid.id);
    return {
      ...toView(bid),
      text: bid.description,
      templateIds: bid.templateIds,
      ai: bid.kind === "ai" ? { templateId: bid.aiTemplateId, model: bid.aiModel, inputTokens: bid.aiInputTokens, outputTokens: bid.aiOutputTokens } : null,
      attempts: attempts.map((a) => ({ attemptNo: a.attemptNo, startedAt: a.startedAt.toISOString(), durationMs: a.durationMs, httpStatus: a.httpStatus, errorCode: a.errorCode, message: describeErrorCode(a.errorCode), retryable: a.retryable, outcome: a.outcome })),
    };
  }

  /** Bids per day for a range of calendar dates (the last 7 days by default), with the AI split and token use. Empty days are listed as zero. */
  async stats(accountId: number, input: { range?: DateRange | undefined; tz: string }): Promise<BidStats> {
    const range = input.range ?? { from: addDays(dateIn(input.tz, this.now()), -6), to: dateIn(input.tz, this.now()), tz: input.tz };
    const [days, byModel] = await Promise.all([this.repo.dailyStats(this.db, accountId, range), this.repo.modelStats(this.db, accountId, range)]);
    const byDay = new Map(days.map((d) => [d.day, d]));
    const daily = datesBetween(range.from, range.to).map((date) => {
      const d = byDay.get(date);
      return { date, count: d ? d.ai + d.basic + d.external : 0, ai: d?.ai ?? 0, basic: d?.basic ?? 0, external: d?.external ?? 0 };
    });
    const sum = (pick: (d: DayStats) => number) => days.reduce((n, d) => n + pick(d), 0);
    const totals = { count: daily.reduce((n, d) => n + d.count, 0), ai: sum((d) => d.ai), basic: sum((d) => d.basic), external: sum((d) => d.external), placed: sum((d) => d.placed), simulated: sum((d) => d.simulated) };
    return { range, daily, totals, tokens: { input: sum((d) => d.inputTokens), output: sum((d) => d.outputTokens) }, byModel };
  }

  private standing: StandingSource | undefined;

  /** Bound once by the container: where Freelancer's own figures for an account (bids left on the plan) are kept. */
  bindStanding(source: StandingSource): void {
    this.standing = source;
  }

  /**
   * The bids the account's plan has left (PRD FR-081). Freelancer's own count when it was read in the last two hours; otherwise
   * what BidPilot has really placed in the current window, against the allowance set on the account.
   */
  async allowance(account: AccountRecord): Promise<AllowanceView> {
    const start = allowanceWindowStart(this.now(), account.allowanceResetDay);
    const local = allowanceStatus(account.bidAllowancePerMonth, await this.repo.countPlacedSince(this.db, account.id, start), start);
    return chooseAllowance(local, (await this.standing?.standingOf(account.id)) ?? null, this.now());
  }

  async get(id: number): Promise<BidRecord> {
    const bid = await this.repo.findById(this.db, id);
    if (!bid) throw new NotFoundError("Bid not found");
    return bid;
  }

  async getView(id: number): Promise<BidView> {
    return toView(await this.get(id));
  }

  // ---- used by the orchestrator -------------------------------------------------------------------------------

  reserve(bid: NewBid): Promise<BidRecord | null> {
    return this.repo.reserve(this.db, bid);
  }
  findForProject(accountId: number, freelancerProjectId: number): Promise<BidRecord | null> {
    return this.repo.find(this.db, accountId, freelancerProjectId);
  }
  finish(id: number, outcome: Parameters<BidsRepository["finish"]>[2]): Promise<void> {
    return this.repo.finish(this.db, id, outcome);
  }
  addAttempt(a: Parameters<BidsRepository["addAttempt"]>[1]): Promise<number> {
    return this.repo.addAttempt(this.db, a);
  }
  attemptCount(bidId: number): Promise<number> {
    return this.repo.attemptCount(this.db, bidId);
  }
  stalePending(olderThan: Date): Promise<BidRecord[]> {
    return this.repo.stalePending(this.db, olderThan);
  }

  purge(retentionDays: number, now: Date = this.now()): Promise<number> {
    return this.repo.deleteCreatedBefore(this.db, new Date(now.getTime() - retentionDays * 86_400_000));
  }

  /** The proposal, price and period for a project, without sending anything. Delegates to the planner. */
  plan(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, rng?: Rng, opts?: { skillId?: number; mode?: ProposalMode }): Promise<BidPlan | BidPlanRefusal> {
    return this.planner.plan(account, project, client, rng, opts);
  }
}
