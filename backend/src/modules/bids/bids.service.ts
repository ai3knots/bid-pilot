import type { Db } from "../../infra/db/client.js";
import { numericToNumber } from "../../shared/domain/money.js";
import type { Rng } from "../../shared/domain/random.js";
import { NotFoundError } from "../../shared/errors/appError.js";
import { decodeKeyset, encodeKeyset } from "../../shared/http/cursor.js";
import type { AccountRecord } from "../accounts/index.js";
import type { EvaluationRow, MatchingService } from "../matching/index.js";
import type { ClientFacts, ProjectFacts, ProjectsService } from "../projects/index.js";
import { allowanceStatus, allowanceWindowStart, type AllowanceStatus } from "./bids.allowance.js";
import type { BidPlanner, ProposalMode } from "./bids.planner.js";
import type { BidsRepository } from "./bids.repository.js";
import { sourceLabel, type BidPlan, type BidPlanRefusal, type BidRecord, type BidView, type NewBid } from "./bids.types.js";

const toView = (b: BidRecord): BidView => {
  const at = b.placedAt ?? b.createdAt;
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
}

export class BidsService {
  private readonly now: () => Date;
  constructor(
    private readonly db: Db,
    private readonly repo: BidsRepository,
    private readonly planner: BidPlanner,
    private readonly projects: ProjectsService,
    private readonly matching: MatchingService,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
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
    return { project, client, evaluation, sent: false, plan, alreadyBid: existing !== null && existing.status !== "failed" };
  }

  async history(accountId: number, opts: { limit: number; cursor?: string | undefined }): Promise<{ items: BidView[]; nextCursor: string | null }> {
    const after = opts.cursor ? decodeKeyset(opts.cursor) : undefined;
    const rows = await this.repo.list(this.db, accountId, opts.limit, after ? { createdAt: after.at, id: after.id } : undefined);
    const page = rows.slice(0, opts.limit);
    const last = page.at(-1);
    return { items: page.map(toView), nextCursor: rows.length > opts.limit && last ? encodeKeyset(last.createdAt, last.id) : null };
  }

  /** The monthly allowance of the account's plan: what BidPilot has really placed in the current window (PRD FR-081). */
  async allowance(account: AccountRecord): Promise<AllowanceStatus> {
    const start = allowanceWindowStart(this.now(), account.allowanceResetDay);
    return allowanceStatus(account.bidAllowancePerMonth, await this.repo.countPlacedSince(this.db, account.id, start), start);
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

  /** The proposal, price and period for a project, without sending anything. Delegates to the planner. */
  plan(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, rng?: Rng, opts?: { skillId?: number; mode?: ProposalMode }): Promise<BidPlan | BidPlanRefusal> {
    return this.planner.plan(account, project, client, rng, opts);
  }
}
