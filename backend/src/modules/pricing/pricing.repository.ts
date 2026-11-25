import { asc, eq } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { currencyPriceRules, periodRules, priceRules, pricingSettings } from "./pricing.schema.js";
import type { CurrencyPriceRuleView, PeriodRuleView, PriceRuleView, PricingSettingsView } from "./pricing.types.js";

export class PricingRepository {
  async getOrCreateSettings(exec: Executor, accountId: number): Promise<PricingSettingsView> {
    await exec.insert(pricingSettings).values({ accountId }).onConflictDoNothing();
    const [row] = await exec.select().from(pricingSettings).where(eq(pricingSettings.accountId, accountId)).limit(1);
    if (!row) throw new Error("pricing settings were not created");
    return { lowerPct: row.lowerPct, higherPct: row.higherPct, defaultPeriodDays: row.defaultPeriodDays };
  }

  async updateSettings(exec: Executor, accountId: number, s: PricingSettingsView): Promise<PricingSettingsView> {
    await this.getOrCreateSettings(exec, accountId);
    await exec.update(pricingSettings).set({ lowerPct: s.lowerPct, higherPct: s.higherPct, defaultPeriodDays: s.defaultPeriodDays }).where(eq(pricingSettings.accountId, accountId));
    return this.getOrCreateSettings(exec, accountId);
  }

  async listPriceRules(exec: Executor, accountId: number): Promise<PriceRuleView[]> {
    const rows = await exec
      .select()
      .from(priceRules)
      .where(eq(priceRules.accountId, accountId))
      .orderBy(asc(priceRules.projectType), asc(priceRules.budgetMinUsd), asc(priceRules.budgetMaxUsd));
    return rows.map((r) => ({
      projectType: r.projectType,
      budgetMinUsd: numericToNumber(r.budgetMinUsd) ?? 0,
      budgetMaxUsd: numericToNumber(r.budgetMaxUsd) ?? 0,
      priceUsd: numericToNumber(r.priceUsd) ?? 0,
    }));
  }

  async replacePriceRules(exec: Executor, accountId: number, rules: readonly PriceRuleView[]): Promise<void> {
    await exec.delete(priceRules).where(eq(priceRules.accountId, accountId));
    if (rules.length) {
      await exec.insert(priceRules).values(
        rules.map((r) => ({
          accountId,
          projectType: r.projectType,
          budgetMinUsd: numberToNumeric(r.budgetMinUsd),
          budgetMaxUsd: numberToNumeric(r.budgetMaxUsd),
          priceUsd: numberToNumeric(r.priceUsd),
        })),
      );
    }
  }

  async listCurrencyPriceRules(exec: Executor, accountId: number): Promise<CurrencyPriceRuleView[]> {
    const rows = await exec
      .select()
      .from(currencyPriceRules)
      .where(eq(currencyPriceRules.accountId, accountId))
      .orderBy(asc(currencyPriceRules.projectType), asc(currencyPriceRules.currencyCode), asc(currencyPriceRules.budgetMin), asc(currencyPriceRules.budgetMax));
    return rows.map((r) => ({
      projectType: r.projectType,
      currencyCode: r.currencyCode,
      budgetMin: numericToNumber(r.budgetMin) ?? 0,
      budgetMax: numericToNumber(r.budgetMax) ?? 0,
      price: numericToNumber(r.price) ?? 0,
    }));
  }

  async replaceCurrencyPriceRules(exec: Executor, accountId: number, rules: readonly CurrencyPriceRuleView[]): Promise<void> {
    await exec.delete(currencyPriceRules).where(eq(currencyPriceRules.accountId, accountId));
    if (rules.length) {
      await exec.insert(currencyPriceRules).values(
        rules.map((r) => ({ accountId, projectType: r.projectType, currencyCode: r.currencyCode, budgetMin: numberToNumeric(r.budgetMin), budgetMax: numberToNumeric(r.budgetMax), price: numberToNumeric(r.price) })),
      );
    }
  }

  async listPeriodRules(exec: Executor, accountId: number): Promise<PeriodRuleView[]> {
    const rows = await exec.select().from(periodRules).where(eq(periodRules.accountId, accountId)).orderBy(asc(periodRules.lowerPriceUsd), asc(periodRules.higherPriceUsd), asc(periodRules.id));
    return rows.map((r) => ({
      lowerPriceUsd: numericToNumber(r.lowerPriceUsd) ?? 0,
      higherPriceUsd: numericToNumber(r.higherPriceUsd) ?? 0,
      days: r.days,
    }));
  }

  async replacePeriodRules(exec: Executor, accountId: number, rules: readonly PeriodRuleView[]): Promise<void> {
    await exec.delete(periodRules).where(eq(periodRules.accountId, accountId));
    if (rules.length) {
      await exec.insert(periodRules).values(
        rules.map((r) => ({ accountId, lowerPriceUsd: numberToNumeric(r.lowerPriceUsd), higherPriceUsd: numberToNumeric(r.higherPriceUsd), days: r.days })),
      );
    }
  }
}
