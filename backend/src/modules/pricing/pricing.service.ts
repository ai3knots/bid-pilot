import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { LocalRateLimitError } from "../../infra/freelancer/rateLimited.js";
import { FlnError } from "../../infra/freelancer/reader.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import { RateLimitedError, UpstreamError, ValidationError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import type { FixedPriceSet, ScopedPriceSets } from "./pricing.engine.js";
import type { PricingRepository } from "./pricing.repository.js";
import type { CategoriesView, CategorySource, CurrencyPriceRuleView, PeriodRuleView, PriceRuleView, PricingSettingsView, ScopedPriceRuleView } from "./pricing.types.js";

/** What a person sends for one scoped price: the skill's name comes from them, a category's from the loaded list, a skill set's from the set. */
export interface ScopedRuleInput {
  scope: "skill" | "skill_set" | "category";
  skillId?: number | undefined;
  skillSetId?: number | undefined;
  categoryId?: number | undefined;
  label?: string | undefined;
  projectType: "fixed" | "hourly";
  currencyCode: string;
  budgetMin: number;
  budgetMax: number;
  price: number;
}

/** A skill's or category's rules in the two forms the pricing engine takes: USD rows, and rows in one currency. */
function toFixedSet(rules: readonly ScopedPriceRuleView[]): FixedPriceSet {
  return {
    usd: rules.filter((r) => r.currencyCode === "USD").map((r) => ({ projectType: r.projectType, budgetMinUsd: r.budgetMin, budgetMaxUsd: r.budgetMax, priceUsd: r.price })),
    currency: rules.filter((r) => r.currencyCode !== "USD").map((r) => ({ projectType: r.projectType, currencyCode: r.currencyCode, budgetMin: r.budgetMin, budgetMax: r.budgetMax, price: r.price })),
  };
}

export class PricingService {
  constructor(
    private readonly db: Db,
    private readonly repo: PricingRepository,
    private readonly audit: AuditService,
    private readonly categorySource?: CategorySource,
    private readonly now: () => Date = () => new Date(),
  ) {}

  listScopedRules(accountId: number): Promise<ScopedPriceRuleView[]> {
    return this.repo.listScopedRules(this.db, accountId);
  }

  /**
   * Replaces the whole list of skill, skill set and category fixed prices. The same range twice for one skill, skill set or category,
   * project type and currency is ambiguous, so it is refused; a category must be one in the loaded category list (its name is taken
   * from there), so a rule can never name a category that no skill could ever match; a skill set must be one of this account's own
   * (not deleted), and its name is taken from the set.
   */
  async replaceScopedRules(actorUserId: number, accountId: number, input: readonly ScopedRuleInput[]): Promise<ScopedPriceRuleView[]> {
    const seen = new Set<string>();
    const categoryNames = new Map<number, string | null>();
    const skillLabels = new Map<number, string>();
    // A skill's name comes from the first row that gives one, so every row of that skill carries the same name.
    for (const r of input) {
      const named = r.scope === "skill" && r.skillId !== undefined ? sanitizeText(r.label ?? "", 120) : "";
      if (named && r.skillId !== undefined && !skillLabels.has(r.skillId)) skillLabels.set(r.skillId, named);
    }

    const setNames = await this.repo.skillSetNames(this.db, accountId, [...new Set(input.flatMap((r) => (r.scope === "skill_set" && r.skillSetId !== undefined ? [r.skillSetId] : [])))]);

    const rules: ScopedPriceRuleView[] = [];
    for (const [i, r] of input.entries()) {
      const idField = r.scope === "skill" ? "skillId" : r.scope === "skill_set" ? "skillSetId" : "categoryId";
      const id = r[idField];
      if (id === undefined) throw new ValidationError([{ path: `rules.${i}.${idField}`, message: `a ${r.scope.replace("_", " ")} price needs a ${r.scope.replace("_", " ")} id` }]);
      const key = `${r.scope}:${id}:${r.projectType}:${r.currencyCode}:${r.budgetMin}:${r.budgetMax}`;
      if (seen.has(key)) throw new ValidationError([{ path: `rules.${i}`, message: `there is already a price for this ${r.scope}, project type, currency and range` }]);
      seen.add(key);
      let label: string;
      if (r.scope === "category") {
        if (!categoryNames.has(id)) categoryNames.set(id, await this.repo.categoryName(this.db, id));
        const name = categoryNames.get(id) ?? null;
        if (name === null) throw new ValidationError([{ path: `rules.${i}.categoryId`, message: "is not a known category: load the categories first" }]);
        label = name;
      } else if (r.scope === "skill_set") {
        const name = setNames.get(id);
        if (name === undefined) throw new ValidationError([{ path: `rules.${i}.skillSetId`, message: "is not one of this account's skill sets" }]);
        label = name;
      } else {
        label = skillLabels.get(id) ?? `Skill #${id}`;
      }
      rules.push({ scope: r.scope, skillId: r.scope === "skill" ? id : null, skillSetId: r.scope === "skill_set" ? id : null, categoryId: r.scope === "category" ? id : null, label, projectType: r.projectType, currencyCode: r.currencyCode, budgetMin: r.budgetMin, budgetMax: r.budgetMax, price: r.price });
    }
    await withTransaction(this.db, (tx) => this.repo.replaceScopedRules(tx, accountId, rules));
    const targets = new Set(rules.map((r) => `${r.scope}:${r.skillId ?? r.skillSetId ?? r.categoryId}`));
    await this.audit.record({
      actorUserId,
      accountId,
      action: "scoped_price_rules.replaced",
      details: { count: rules.length, skills: new Set(rules.filter((r) => r.scope === "skill").map((r) => r.skillId)).size, skillSets: new Set(rules.filter((r) => r.scope === "skill_set").map((r) => r.skillSetId)).size, categories: new Set(rules.filter((r) => r.scope === "category").map((r) => r.categoryId)).size, targets: targets.size },
    });
    return this.listScopedRules(accountId);
  }

  listCategories(): Promise<CategoriesView> {
    return this.repo.listCategories(this.db);
  }

  /** Loads Freelancer's categories with the account's token and replaces the cached list. */
  async refreshCategories(actorUserId: number, accountId: number): Promise<CategoriesView & { unreadable: number }> {
    if (!this.categorySource) throw new Error("the category source is not configured");
    let loaded;
    try {
      loaded = await this.categorySource.load(accountId);
    } catch (err) {
      if (err instanceof LocalRateLimitError) throw new RateLimitedError("BidPilot is close to Freelancer's rate limit. Try again shortly.", Math.ceil(err.retryAfterMs / 1000));
      if (err instanceof FlnError) throw new UpstreamError("Could not read the categories from Freelancer", { status: err.status, retryable: err.retryable }, { cause: err });
      throw err;
    }
    const bySkill = new Map<number, { skillId: number; categoryId: number; categoryName: string }>();
    for (const c of loaded.categories) for (const skillId of c.skillIds) bySkill.set(skillId, { skillId, categoryId: c.id, categoryName: c.name });
    if (!bySkill.size) throw new UpstreamError("Freelancer's category list had no skills in it, so nothing was changed", { retryable: false });
    await withTransaction(this.db, (tx) => this.repo.replaceCategories(tx, [...bySkill.values()], this.now()));
    await this.audit.record({ actorUserId, accountId, action: "categories.refreshed", details: { categories: loaded.categories.length, skills: bySkill.size } });
    return { ...(await this.listCategories()), unreadable: loaded.unreadable };
  }

  /**
   * What pricing a bid built around each of these skills needs: the account's settings, and for any one of the skills its own
   * fixed prices, those of the skill sets that hold it right now, and those of its category, in the form the pricing engine takes.
   * One read of the sets, the categories and the rules, however many skills are asked about. `of(undefined)` (no skill known) has no
   * skill, skill set or category prices. A skill in several sets with prices is priced by all of their rows together (the narrowest
   * range that holds the budget wins); rows that tie exactly are settled in favour of the set created first.
   */
  async scopedFor(accountId: number, skillIds: readonly number[]): Promise<{ settings: PricingSettingsView; of: (skillId: number | undefined) => ScopedPriceSets }> {
    const [categories, sets] = await Promise.all([this.repo.categoriesOfSkills(this.db, skillIds), this.repo.skillSetsOfSkills(this.db, accountId, skillIds)]);
    const [settings, rules] = await Promise.all([this.getSettings(accountId), this.repo.listScopedRulesFor(this.db, accountId, skillIds, [...new Set(categories.values())], [...new Set([...sets.values()].flat())])]);
    const of = (skillId: number | undefined): ScopedPriceSets => {
      if (skillId === undefined) return {};
      const categoryId = categories.get(skillId);
      const setIds = sets.get(skillId) ?? [];
      return {
        skill: toFixedSet(rules.filter((r) => r.scope === "skill" && r.skillId === skillId)),
        ...(setIds.length === 0 ? {} : { skillSet: toFixedSet(setIds.flatMap((id) => rules.filter((r) => r.scope === "skill_set" && r.skillSetId === id))) }),
        ...(categoryId === undefined ? {} : { category: toFixedSet(rules.filter((r) => r.scope === "category" && r.categoryId === categoryId)) }),
      };
    };
    return { settings, of };
  }

  getSettings(accountId: number): Promise<PricingSettingsView> {
    return this.repo.getOrCreateSettings(this.db, accountId);
  }

  async updateSettings(actorUserId: number, accountId: number, settings: PricingSettingsView): Promise<PricingSettingsView> {
    const view = await this.repo.updateSettings(this.db, accountId, settings);
    await this.audit.record({ actorUserId, accountId, action: "pricing.updated", details: {} });
    return view;
  }

  listPriceRules(accountId: number): Promise<PriceRuleView[]> {
    return this.repo.listPriceRules(this.db, accountId);
  }

  /** Replaces the whole list. Two rules for the same type and range would be ambiguous, so they are rejected. */
  async replacePriceRules(actorUserId: number, accountId: number, rules: PriceRuleView[]): Promise<PriceRuleView[]> {
    const seen = new Set<string>();
    rules.forEach((r, i) => {
      const key = `${r.projectType}:${r.budgetMinUsd}:${r.budgetMaxUsd}`;
      if (seen.has(key)) throw new ValidationError([{ path: `rules.${i}`, message: "duplicate range for this project type" }]);
      seen.add(key);
    });
    await withTransaction(this.db, (tx) => this.repo.replacePriceRules(tx, accountId, rules));
    await this.audit.record({ actorUserId, accountId, action: "price_rules.replaced", details: { count: rules.length } });
    return this.listPriceRules(accountId);
  }

  listCurrencyPriceRules(accountId: number): Promise<CurrencyPriceRuleView[]> {
    return this.repo.listCurrencyPriceRules(this.db, accountId);
  }

  /** Replaces the whole list of prices written in a project's own currency. The same range twice for one currency is ambiguous, so it is rejected. */
  async replaceCurrencyPriceRules(actorUserId: number, accountId: number, rules: CurrencyPriceRuleView[]): Promise<CurrencyPriceRuleView[]> {
    const seen = new Set<string>();
    rules.forEach((r, i) => {
      const key = `${r.projectType}:${r.currencyCode}:${r.budgetMin}:${r.budgetMax}`;
      if (seen.has(key)) throw new ValidationError([{ path: `rules.${i}`, message: "duplicate range for this project type and currency" }]);
      seen.add(key);
    });
    await withTransaction(this.db, (tx) => this.repo.replaceCurrencyPriceRules(tx, accountId, rules));
    await this.audit.record({ actorUserId, accountId, action: "currency_price_rules.replaced", details: { count: rules.length } });
    return this.listCurrencyPriceRules(accountId);
  }

  listPeriodRules(accountId: number): Promise<PeriodRuleView[]> {
    return this.repo.listPeriodRules(this.db, accountId);
  }

  async replacePeriodRules(actorUserId: number, accountId: number, rules: PeriodRuleView[]): Promise<PeriodRuleView[]> {
    await withTransaction(this.db, (tx) => this.repo.replacePeriodRules(tx, accountId, rules));
    await this.audit.record({ actorUserId, accountId, action: "period_rules.replaced", details: { count: rules.length } });
    return this.listPeriodRules(accountId);
  }
}
