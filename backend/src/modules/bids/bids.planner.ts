import type { Db } from "../../infra/db/client.js";
import { fetchBidInfo, type FlnBidInfo } from "../../infra/freelancer/projectsApi.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import { LlmError, type LlmGateway } from "../../infra/llm/gateway.js";
import { seededRng, type Rng } from "../../shared/domain/random.js";
import { UpstreamError } from "../../shared/errors/appError.js";
import type { AccountRecord, AccountsService } from "../accounts/index.js";
import type { AiTemplateView, AiTemplatesService } from "../ai-templates/index.js";
import type { MatchingService } from "../matching/index.js";
import { PricingError, computeBidPrice, resolvePeriod, type PriceSource, type PricingService } from "../pricing/index.js";
import type { ClientFacts, ProjectFacts, SuggestedBid } from "../projects/index.js";
import { assembleProposal, buildAiPrompt, checkAiProposal, checkProposalQuality, cleanModelOutput, pickAiTemplate, selectSkill, type AccountSkill } from "../proposals/index.js";
import type { SkillsService } from "../skills/index.js";
import type { TemplatesService } from "../templates/index.js";
import type { BidsRepository } from "./bids.repository.js";
import type { AiUsage, BidPlan, BidPlanRefusal } from "./bids.types.js";

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;

/** Proposals compared with a new one for the similarity check. */
const RECENT_BIDS = 20;

/**
 * A model that writes a proposal the quality guard rejects (usually one far shorter than asked) is asked once more, told what was
 * wrong. Two drafts in all. Not for a draft that leaked the prompt or assistant text: that is the model obeying a stranger's
 * instructions, and asking again would only repeat it.
 */
const MAX_AI_DRAFTS = 2;
const REDRAFTABLE = new Set(["TOO_SHORT", "TOO_LONG", "EMPTY", "UNRESOLVED_WILDCARD", "FOREIGN_LINK", "CONTACT_DETAILS", "TOO_SIMILAR"]);

export interface Quote {
  amount: number;
  amountUsd: number;
  periodDays: number;
  /** Which step of the price order decided it: a skill's price, its category's price, an account-wide fixed price, or the formula. */
  priceSource: PriceSource;
  /** `freelancer`: an hourly bid takes the period Freelancer itself suggests for the project, because its unit is not documented. */
  periodSource: "rule" | "default" | "freelancer";
  clamped: boolean;
}

/** "auto" lets the account's rules decide between an AI bid and a template bid; the others force one (previews, Customize). */
export type ProposalMode = "auto" | "ai" | "basic";

export interface PlanOptions {
  /** Build the proposal around this project skill (a skill link, or per-skill generation in Customize). */
  skillId?: number;
  /** A bid range already fetched, so the call is not made twice. */
  bidInfo?: FlnBidInfo;
  mode?: ProposalMode;
}

interface CallLimiter {
  hit(scope: string, subject: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>;
}

export interface PlannerOptions {
  maxSimilarity: number;
  /** Absent when AI proposals are off: every bid is then built from templates. */
  llm?: LlmGateway | undefined;
  maxOutputTokens: number;
  /** A ceiling on provider calls per hour across all accounts. */
  maxLlmCallsPerHour: number;
  callLimiter?: CallLimiter | undefined;
  now?: () => Date;
}

type AiAttempt =
  | { ok: true; text: string; ai: AiUsage; quality: { ok: boolean; issues: { code: string; message: string }[] } }
  | { ok: false; reason: "NOT_CONFIGURED" | "NO_AI_TEMPLATE" | "FILTERS" }
  | { ok: false; reason: "LLM_BUDGET" | "LLM_ERROR" | "AI_TEMPLATE_UNRESOLVED" | "AI_QUALITY"; detail: string };

/** Why an AI-only account got no AI proposal, in words (it follows "this account bids with AI only, and"). */
function aiOnlyReason(attempt: Exclude<AiAttempt, { ok: true }>, noAiTemplate: string): string {
  switch (attempt.reason) {
    case "NOT_CONFIGURED":
      return "no AI provider is configured";
    case "NO_AI_TEMPLATE":
      return noAiTemplate;
    case "FILTERS":
      return "the project does not pass the account's AI bid filters";
    default:
      return attempt.detail;
  }
}

export class BidPlanner {
  constructor(
    private readonly db: Db,
    private readonly repo: BidsRepository,
    private readonly accounts: AccountsService,
    private readonly skills: SkillsService,
    private readonly templates: TemplatesService,
    private readonly pricing: PricingService,
    private readonly aiTemplates: AiTemplatesService,
    private readonly matching: MatchingService,
    private readonly options: PlannerOptions,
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

  /**
   * A suggested price and period for each project, from the account's rules alone. It never calls Freelancer (the real
   * allowed range costs a call from the 400-per-hour bid budget), so the budget range stands in for the bounds and the
   * real clamp still happens when a bid is placed. The draw is seeded by the project, so a card shows the same number
   * every time the feed is read; the person can edit it, and the front end sends the edited amount back.
   */
  async estimateMany(accountId: number, list: readonly ProjectFacts[]): Promise<(SuggestedBid | null)[]> {
    // The skill a bid on each project would be built around decides which skill or category pricing rule applies. It is the
    // same pick the real bid makes, seeded by the project so a card shows the same price every time; an account with no
    // priority order picks at random when it really bids, so this is an estimate.
    const accountSkills = (await this.skills.list(accountId)).map((s): AccountSkill => ({ id: s.skillId, name: s.name, state: s.state, enabled: s.enabled, priority: s.priority }));
    const aiTemplates = await this.aiTemplatesFor(accountId);
    const focusOf = new Map<number, number | undefined>();
    for (const project of list) {
      const picked = selectSkill(project.skills, accountSkills, seededRng(project.freelancerProjectId));
      const ai = picked.ok ? pickAiTemplate(aiTemplates, picked.matching, accountSkills, seededRng(project.freelancerProjectId)) : null;
      focusOf.set(project.freelancerProjectId, picked.ok ? (ai?.skill.id ?? picked.skill.id) : undefined);
    }
    const [scoped, priceRules, currencyRules, periodRules] = await Promise.all([this.pricing.scopedFor(accountId, [...focusOf.values()].filter((v): v is number => v !== undefined)), this.pricing.listPriceRules(accountId), this.pricing.listCurrencyPriceRules(accountId), this.pricing.listPeriodRules(accountId)]);
    return list.map((project) => {
      if (project.budgetMin === null || project.budgetMax === null || project.exchangeRate === null || (project.type !== "fixed" && project.type !== "hourly")) return null;
      const sets = scoped.of(focusOf.get(project.freelancerProjectId));
      try {
        const price = computeBidPrice({ type: project.type, min: project.budgetMin, max: project.budgetMax, exchangeRate: project.exchangeRate, currencyCode: project.currencyCode }, scoped.settings, priceRules, undefined, seededRng(project.freelancerProjectId), currencyRules, sets);
        return { amount: price.amount, currency: project.currencyCode, periodDays: resolvePeriod(price.amountUsd, periodRules, scoped.settings.defaultPeriodDays).days };
      } catch (err) {
        if (err instanceof PricingError) return null;
        throw err;
      }
    });
  }

  /**
   * Price and period from the account's rules, clamped into the allowed range (PRD FR-100 to FR-112). No proposal needed.
   * `focusSkillId` is the skill the bid is built around. The price is the first that applies of: a fixed price for that skill,
   * a fixed price for its category, an account-wide fixed price for the budget range, then the formula.
   */
  async quote(account: AccountRecord, project: ProjectFacts, bidInfo: FlnBidInfo, rng: Rng = Math.random, focusSkillId?: number): Promise<Quote | BidPlanRefusal> {
    if (project.budgetMin === null || project.budgetMax === null || project.exchangeRate === null || (project.type !== "fixed" && project.type !== "hourly")) {
      return { ok: false, reason: "BUDGET_UNUSABLE", detail: "the project has no usable budget or exchange rate" };
    }
    const [scoped, priceRules, currencyRules, periodRules] = await Promise.all([this.pricing.scopedFor(account.id, focusSkillId === undefined ? [] : [focusSkillId]), this.pricing.listPriceRules(account.id), this.pricing.listCurrencyPriceRules(account.id), this.pricing.listPeriodRules(account.id)]);
    const sets = scoped.of(focusSkillId);
    try {
      const price = computeBidPrice(
        { type: project.type, min: project.budgetMin, max: project.budgetMax, exchangeRate: project.exchangeRate, currencyCode: project.currencyCode },
        scoped.settings,
        priceRules,
        { minimum: bidInfo.minimum, maximum: bidInfo.maximum },
        rng,
        currencyRules,
        sets,
      );
      // The Project Period rules are written for a fixed price's days. An hourly bid's period is not days (the docs only describe days),
      // so it takes the period Freelancer suggests for that very project, which it is bound to accept; the rules decide only when it gave none.
      const suggested = bidInfo.defaultPeriodDays;
      const period = project.type === "hourly" && suggested !== null && Number.isInteger(suggested) && suggested >= 1 && suggested <= 365 ? { days: suggested, source: "freelancer" as const } : resolvePeriod(price.amountUsd, periodRules, scoped.settings.defaultPeriodDays);
      return { amount: price.amount, amountUsd: price.amountUsd, periodDays: period.days, priceSource: price.source, periodSource: period.source, clamped: price.clamped };
    } catch (err) {
      if (err instanceof PricingError) return { ok: false, reason: "BUDGET_UNUSABLE", detail: err.message };
      throw err;
    }
  }

  /**
   * Works out the whole bid for a project without sending anything: the proposal (AI when the account's rules call for it
   * and it works, otherwise from templates), the price and period from its rules, and the quality guard's verdict. The
   * same code feeds the read-only preview, the manual bid buttons and the orchestrator, so what you preview is what
   * would be sent. Any AI failure falls back to a template bid and says why (PRD FR-060); AI never blocks a bid.
   */
  async plan(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, rng: Rng = Math.random, opts: PlanOptions = {}): Promise<BidPlan | BidPlanRefusal> {
    const mode = opts.mode ?? "auto";
    const [accountSkills, assembly] = await Promise.all([this.skills.list(account.id), this.templates.assemblyData(account.id)]);
    const skillView: AccountSkill[] = accountSkills.map((s) => ({ id: s.skillId, name: s.name, state: s.state, enabled: s.enabled, priority: s.priority }));

    // One skill drives the bid, chosen once so an AI attempt and a template fallback talk about the same thing.
    const drawn = selectSkill(project.skills, skillView, rng, opts.skillId);
    if (!drawn.ok) return { ok: false, reason: drawn.reason === "excluded_skill" ? "EXCLUDED_SKILL" : "NO_MATCHING_SKILL", detail: drawn.detail };
    // When AI may write the bid, the template is chosen first: the one covering the most of the project's skills, with the focus
    // skill taken from inside it, so a draw can never land on a skill without a template while another skill has one.
    const aiPick = mode === "basic" ? null : pickAiTemplate(await this.aiTemplatesFor(account.id), drawn.matching, skillView, rng, opts.skillId);
    let selection = aiPick ? { ...drawn, skill: aiPick.skill } : drawn;
    const noAiTemplate = opts.skillId === undefined ? "no AI template is written for any of the project's skills" : `no AI template is written for "${drawn.skill.name}"`;

    let proposal: { text: string; kind: "ai" | "basic"; templateIds: number[]; ai?: AiUsage; quality: { ok: boolean; issues: { code: string; message: string }[] } } | undefined;
    let fallback: { reason: string; detail: string } | undefined;
    let prefetchedBidInfo: FlnBidInfo | undefined = opts.bidInfo;

    // An account set to bid with AI only never gets a template in place of the AI: no AI proposal, no bid. It applies to "auto"
    // (autobid and quick bids); a person who picks a mode in Customize has made that choice.
    const aiOnly = mode === "auto" && (await this.repo.getSettings(this.db, account.id)).aiOnly;

    if (mode !== "basic") {
      // Overlap Freelancer's bid-info lookup with the LLM call when we already know a template fallback exists,
      // keeping mode="ai" failures and NO_MATCHING_TEMPLATE free of extra bid-info calls.
      const canParallelBidInfo = mode === "auto" && !aiOnly && !prefetchedBidInfo && assembly.templates.some((t) => t.skillIds.includes(selection.skill.id));
      const [attempt, fetchedBidInfo] = canParallelBidInfo
        ? await Promise.all([this.tryAi(account, project, client, selection, aiPick?.template, false), this.readBidInfo(account, project)])
        : [await this.tryAi(account, project, client, selection, aiPick?.template, mode === "ai"), undefined];
      if (fetchedBidInfo) prefetchedBidInfo = fetchedBidInfo;

      if (attempt.ok) {
        proposal = { text: attempt.text, kind: "ai", templateIds: [], ai: attempt.ai, quality: attempt.quality };
      } else if (aiOnly) {
        return { ok: false, reason: attempt.reason === "NO_AI_TEMPLATE" ? "NO_AI_TEMPLATE" : "AI_UNAVAILABLE", detail: `this account bids with AI only, and ${aiOnlyReason(attempt, noAiTemplate)}` };
      } else if (mode === "ai") {
        // Asked for AI explicitly: say why it cannot be had, rather than quietly handing back something else.
        return attempt.reason === "NO_AI_TEMPLATE"
          ? { ok: false, reason: "NO_AI_TEMPLATE", detail: noAiTemplate }
          : { ok: false, reason: "AI_UNAVAILABLE", detail: "detail" in attempt ? attempt.detail : "AI proposals are not available for this project" };
      } else if ("detail" in attempt) {
        fallback = { reason: attempt.reason, detail: attempt.detail }; // AI was tried and failed: the bid still goes out, from templates
      }
    }

    if (!proposal) {
      // The AI's skill may have no basic template. Rather than refuse, write the template bid around a skill that has one.
      if (opts.skillId === undefined && !assembly.templates.some((t) => t.skillIds.includes(selection.skill.id))) {
        const withTemplate = selectSkill(project.skills, skillView, rng, undefined, new Set(assembly.templates.flatMap((t) => t.skillIds)));
        if (withTemplate.ok) selection = withTemplate;
      }
      const assembled = assembleProposal({
        categories: assembly.categories,
        templates: assembly.templates,
        projectSkills: project.skills,
        accountSkills: skillView,
        context: { projectTitle: project.title, country: client?.countryName ?? undefined },
        rng,
        skillId: selection.skill.id,
      });
      if (!assembled.ok) return { ok: false, reason: assembled.reason === "excluded_skill" ? "EXCLUDED_SKILL" : assembled.reason === "no_matching_skill" ? "NO_MATCHING_SKILL" : "NO_MATCHING_TEMPLATE", detail: assembled.detail };
      // Links in the user's own templates are theirs; any other link in a proposal fails the guard (PRD FR-084).
      const ownLinks = assembly.templates.flatMap((t) => t.content.match(URL_PATTERN) ?? []);
      const quality = checkProposalQuality(assembled.text, { allowedLinks: ownLinks, recentBids: await this.repo.recentTexts(this.db, account.id, RECENT_BIDS), maxSimilarity: this.options.maxSimilarity });
      proposal = { text: assembled.text, kind: "basic", templateIds: assembled.paragraphs.map((p) => p.templateId), quality: { ok: quality.ok, issues: quality.issues } };
    }

    const bidInfo = prefetchedBidInfo ?? (await this.readBidInfo(account, project));
    const quote = await this.quote(account, project, bidInfo, rng, selection.skill.id);
    if ("ok" in quote) return quote;

    return {
      ok: true,
      amount: quote.amount,
      amountUsd: quote.amountUsd,
      periodDays: quote.periodDays,
      text: proposal.text,
      kind: proposal.kind,
      skill: selection.skill,
      templateIds: proposal.templateIds,
      ...(proposal.ai ? { ai: proposal.ai } : {}),
      ...(fallback ? { fallback } : {}),
      priceSource: quote.priceSource,
      periodSource: quote.periodSource,
      clamped: quote.clamped,
      allowedRange: { minimum: bidInfo.minimum, maximum: bidInfo.maximum },
      suggestedByFreelancer: { amount: bidInfo.defaultAmount, periodDays: bidInfo.defaultPeriodDays },
      quality: proposal.quality,
    };
  }

  /** The account's AI templates, or none when AI proposals are not configured (the skill draw is then left as it always was). */
  private async aiTemplatesFor(accountId: number): Promise<AiTemplateView[]> {
    if (!this.options.llm) return [];
    return (await this.aiTemplates.list(accountId, { sort: "createdAt", order: "asc", page: 1, pageSize: 100 })).rows;
  }

  /**
   * One attempt at an AI proposal. It is skipped quietly when it does not apply (not configured, no AI template for the
   * skill, or the project does not meet the account's AI filters, PRD FR-120) and reported as a failure when it was tried
   * and did not work (a provider error, the hourly ceiling, an unfilled placeholder, a proposal that failed the guard).
   * `explicit` is true when the person asked for AI: the account's AI filters then do not decide, the person did.
   */
  private async tryAi(account: AccountRecord, project: ProjectFacts, client: ClientFacts | null, selection: { skill: { id: number; name: string }; matching: { id: number; name: string }[] }, template: AiTemplateView | undefined, explicit: boolean): Promise<AiAttempt> {
    const llm = this.options.llm;
    if (!llm) return { ok: false, reason: "NOT_CONFIGURED" };
    if (!template) return { ok: false, reason: "NO_AI_TEMPLATE" };

    if (!explicit) {
      const now = this.options.now?.() ?? new Date();
      if ((await this.matching.recheck(account.id, project, client, now, "ai")).length) return { ok: false, reason: "FILTERS" };
    }

    const templateInput = { id: template.id, wordCount: template.wordCount, content: template.content, portfolioLinks: template.portfolioLinks };
    const base = {
      project: { title: project.title, description: project.description, skills: project.skills.map((s) => s.name), country: client?.countryName ?? null },
      template: templateInput,
      skill: selection.skill.name,
      matchingSkills: selection.matching.map((s) => s.name),
    };
    const recentBids = await this.repo.recentTexts(this.db, account.id, RECENT_BIDS);

    let revision: { previousWords: number; problems: string[] } | undefined;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    const add = (total: number | null, n: number | null): number | null => (n === null ? total : (total ?? 0) + n);
    for (let draft = 1; ; draft++) {
      const prompt = buildAiPrompt({ ...base, ...(revision ? { revision } : {}) });
      if (prompt.unresolved.length) return { ok: false, reason: "AI_TEMPLATE_UNRESOLVED", detail: `the AI template has placeholders that could not be filled: ${prompt.unresolved.join(", ")}` };

      // A ceiling on spend, counted per call (a second draft is a second call): past it, bids carry on from templates instead of calling the provider.
      const budget = await this.options.callLimiter?.hit("llm", "global", this.options.maxLlmCallsPerHour, 3600);
      if (budget && !budget.allowed) return { ok: false, reason: "LLM_BUDGET", detail: `the hourly limit of ${this.options.maxLlmCallsPerHour} AI calls was reached` };

      let result;
      try {
        result = await llm.generate({ system: prompt.system, user: prompt.user, maxOutputTokens: this.options.maxOutputTokens });
      } catch (err) {
        if (!(err instanceof LlmError)) throw err; // a bug, not a provider answer
        return { ok: false, reason: "LLM_ERROR", detail: err.fatal ? `the AI provider rejected the request (HTTP ${err.status ?? "?"}); check the key and the model` : err.message };
      }
      inputTokens = add(inputTokens, result.usage.inputTokens);
      outputTokens = add(outputTokens, result.usage.outputTokens);

      const text = cleanModelOutput(result.text);
      const quality = checkAiProposal(text, { template: templateInput, recentBids, maxSimilarity: this.options.maxSimilarity });
      if (quality.ok) return { ok: true, text, ai: { templateId: template.id, model: result.usage.model, inputTokens, outputTokens, drafts: draft }, quality: { ok: true, issues: [] } };

      const redraft = draft < MAX_AI_DRAFTS && quality.issues.every((i) => REDRAFTABLE.has(i.code));
      if (!redraft) return { ok: false, reason: "AI_QUALITY", detail: `the AI proposal failed the quality check${draft > 1 ? ` after ${draft} drafts` : ""}: ${quality.issues.map((i) => i.code).join(", ")}` };
      revision = { previousWords: text.split(/\s+/).filter(Boolean).length, problems: quality.issues.map((i) => i.message) };
    }
  }
}
