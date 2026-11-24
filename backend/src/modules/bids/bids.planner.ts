import type { Db } from "../../infra/db/client.js";
import { fetchBidInfo, type FlnBidInfo } from "../../infra/freelancer/projectsApi.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import type { Rng } from "../../shared/domain/random.js";
import { UpstreamError } from "../../shared/errors/appError.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import { PricingError, computeBidPrice, resolvePeriod, type PricingService } from "../pricing/index.js";
import type { ClientFacts, ProjectFacts } from "../projects/index.js";
import { assembleProposal, checkProposalQuality, type AccountSkill } from "../proposals/index.js";
import type { SkillsService } from "../skills/index.js";
import type { TemplatesService } from "../templates/index.js";
import type { BidsRepository } from "./bids.repository.js";
import type { BidPlan, BidPlanRefusal } from "./bids.types.js";

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;

/** Proposals compared with a new one for the similarity check. */
const RECENT_BIDS = 20;

export interface Quote {
  amount: number;
  amountUsd: number;
  periodDays: number;
  priceSource: "fixed_rule" | "formula";
  periodSource: "rule" | "default";
  clamped: boolean;
}

export interface PlanOptions {
  /** Build the proposal around this project skill (a skill link, or per-skill generation in Customize). */
  skillId?: number;
  /** A bid range already fetched, so the call is not made twice. */
  bidInfo?: FlnBidInfo;
}

export class BidPlanner {
  constructor(
    private readonly db: Db,
    private readonly repo: BidsRepository,
    private readonly accounts: AccountsService,
    private readonly skills: SkillsService,
    private readonly templates: TemplatesService,
    private readonly pricing: PricingService,
    private readonly options: { maxSimilarity: number } = { maxSimilarity: 0.85 },
  ) {}

  /**
   * The range Freelancer allows for this project and its suggested bid: one call from the "bids" budget. Our own budget
   * running out is passed through as it is, because it says exactly when to retry.
   */
  async readBidInfo(account: AccountRecord, project: ProjectFacts): Promise<FlnBidInfo> {
    const reader = await this.accounts.readerFor(account.id);
    try {
      return await fetchBidInfo(reader, project.freelancerProjectId);
    } catch (err) {
      if (err instanceof LocalRateLimitError) throw err;
      if (err instanceof FlnError) throw new UpstreamError("Could not read the bid range from Freelancer", { status: err.status, retryable: err.retryable }, { cause: err });
      throw err;
    }
  }

  /** Price and period from the account's rules, clamped into the allowed range (PRD FR-100 to FR-112). No proposal needed. */
  async quote(account: AccountRecord, project: ProjectFacts, bidInfo: FlnBidInfo, rng: Rng = Math.random): Promise<Quote | BidPlanRefusal> {
    if (project.budgetMin === null || project.budgetMax === null || project.exchangeRate === null || (project.type !== "fixed" && project.type !== "hourly")) {
      return { ok: false, reason: "BUDGET_UNUSABLE", detail: "the project has no usable budget or exchange rate" };
    }
    const [settings, priceRules, periodRules] = await Promise.all([this.pricing.getSettings(account.id), this.pricing.listPriceRules(account.id), this.pricing.listPeriodRules(account.id)]);
    try {
      const price = computeBidPrice(
        { type: project.type, min: project.budgetMin, max: project.budgetMax, exchangeRate: project.exchangeRate },
        settings,
        priceRules,
        { minimum: bidInfo.minimum, maximum: bidInfo.maximum },
        rng,
      );
      const period = resolvePeriod(price.amountUsd, periodRules, settings.defaultPeriodDays);
      return { amount: price.amount, amountUsd: price.amountUsd, periodDays: period.days, priceSource: price.source, periodSource: period.source, clamped: price.clamped };
    } catch (err) {
      if (err instanceof PricingError) return { ok: false, reason: "BUDGET_UNUSABLE", detail: err.message };
      throw err;
    }
  }

  /**
   * Works out the whole bid for a project without sending anything: the proposal from the account's templates, the price
   * and period from its rules, and the quality guard's verdict. The same code feeds the read-only preview, the manual
   * bid buttons and the orchestrator, so what you preview is what would be sent.
   */
  async plan(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, rng: Rng = Math.random, opts: PlanOptions = {}): Promise<BidPlan | BidPlanRefusal> {
    const [accountSkills, assembly] = await Promise.all([this.skills.list(account.id), this.templates.assemblyData(account.id)]);

    const skillView: AccountSkill[] = accountSkills.map((s) => ({ id: s.skillId, name: s.name, state: s.state, enabled: s.enabled, priority: s.priority }));
    const assembled = assembleProposal({
      categories: assembly.categories,
      templates: assembly.templates,
      projectSkills: project.skills,
      accountSkills: skillView,
      context: { projectTitle: project.title, country: client?.countryName ?? undefined },
      rng,
      ...(opts.skillId !== undefined ? { skillId: opts.skillId } : {}),
    });
    if (!assembled.ok) {
      const reason = assembled.reason === "excluded_skill" ? "EXCLUDED_SKILL" : assembled.reason === "no_matching_skill" ? "NO_MATCHING_SKILL" : "NO_MATCHING_TEMPLATE";
      return { ok: false, reason, detail: assembled.detail };
    }

    const bidInfo = opts.bidInfo ?? (await this.readBidInfo(account, project));
    const quote = await this.quote(account, project, bidInfo, rng);
    if ("ok" in quote) return quote;

    // Links in the user's own templates are theirs; any other link in a proposal fails the guard (PRD FR-084).
    const ownLinks = assembly.templates.flatMap((t) => t.content.match(URL_PATTERN) ?? []);
    const quality = checkProposalQuality(assembled.text, {
      allowedLinks: ownLinks,
      recentBids: await this.repo.recentTexts(this.db, account.id, RECENT_BIDS),
      maxSimilarity: this.options.maxSimilarity,
    });

    return {
      ok: true,
      amount: quote.amount,
      amountUsd: quote.amountUsd,
      periodDays: quote.periodDays,
      text: assembled.text,
      kind: "basic",
      skill: assembled.skill,
      templateIds: assembled.paragraphs.map((p) => p.templateId),
      priceSource: quote.priceSource,
      periodSource: quote.periodSource,
      clamped: quote.clamped,
      allowedRange: { minimum: bidInfo.minimum, maximum: bidInfo.maximum },
      suggestedByFreelancer: { amount: bidInfo.defaultAmount, periodDays: bidInfo.defaultPeriodDays },
      quality: { ok: quality.ok, issues: quality.issues },
    };
  }
}
