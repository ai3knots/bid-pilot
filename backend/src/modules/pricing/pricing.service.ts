import type { Db } from "../../infra/db/client.js";
import { withTransaction } from "../../infra/db/client.js";
import { ValidationError } from "../../shared/errors/appError.js";
import type { AuditService } from "../audit/index.js";
import type { PricingRepository } from "./pricing.repository.js";
import type { CurrencyPriceRuleView, PeriodRuleView, PriceRuleView, PricingSettingsView } from "./pricing.types.js";

export class PricingService {
  constructor(
    private readonly db: Db,
    private readonly repo: PricingRepository,
    private readonly audit: AuditService,
  ) {}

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
