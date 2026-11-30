import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../infra/db/client.js";
import { numberToNumeric, numericToNumber } from "../../shared/domain/money.js";
import { skillSetItems, skillSets } from "../skill-sets/skillSets.schema.js";
import { currencyPriceRules, periodRules, priceRules, pricingSettings, scopedPriceRules, skillCategories } from "./pricing.schema.js";
import type { CategoriesView, CurrencyPriceRuleView, PeriodRuleView, PriceRuleView, PricingSettingsView, ScopedPriceRuleView } from "./pricing.types.js";

/** `setName` is the skill set's current name, which a skill set's rule shows instead of the label saved with it. */
const toScopedView = (r: typeof scopedPriceRules.$inferSelect, setName?: string | null): ScopedPriceRuleView => ({
  scope: r.scope,
  skillId: r.skillId,
  skillSetId: r.skillSetId,
  categoryId: r.categoryId,
  label: r.scope === "skill_set" ? (setName ?? r.label) : r.label,
  projectType: r.projectType,
  currencyCode: r.currencyCode,
  budgetMin: numericToNumber(r.budgetMin) ?? 0,
  budgetMax: numericToNumber(r.budgetMax) ?? 0,
  price: numericToNumber(r.price) ?? 0,
});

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

  /** Every rule of the account. A skill set's rules are listed under the set's current name, and not at all once the set was deleted. */
  async listScopedRules(exec: Executor, accountId: number): Promise<ScopedPriceRuleView[]> {
    const rows = await exec
      .select({ rule: scopedPriceRules, setName: skillSets.name })
      .from(scopedPriceRules)
      .leftJoin(skillSets, eq(skillSets.id, scopedPriceRules.skillSetId))
      .where(and(eq(scopedPriceRules.accountId, accountId), or(sql`${scopedPriceRules.scope} <> 'skill_set'`, isNull(skillSets.deletedAt))))
      .orderBy(asc(scopedPriceRules.scope), sql`lower(coalesce(${skillSets.name}, ${scopedPriceRules.label}))`, asc(scopedPriceRules.projectType), asc(scopedPriceRules.currencyCode), asc(scopedPriceRules.budgetMin), asc(scopedPriceRules.budgetMax));
    return rows.map((r) => toScopedView(r.rule, r.setName));
  }

  /**
   * Only the rules for these skills, these skill sets and these categories: what pricing a bid (or a feed page) needs, however many
   * rules the account has.
   */
  async listScopedRulesFor(exec: Executor, accountId: number, skillIds: readonly number[], categoryIds: readonly number[], skillSetIds: readonly number[] = []): Promise<ScopedPriceRuleView[]> {
    const wanted = [
      skillIds.length ? and(eq(scopedPriceRules.scope, "skill"), inArray(scopedPriceRules.skillId, [...skillIds])) : undefined,
      skillSetIds.length ? and(eq(scopedPriceRules.scope, "skill_set"), inArray(scopedPriceRules.skillSetId, [...skillSetIds])) : undefined,
      categoryIds.length ? and(eq(scopedPriceRules.scope, "category"), inArray(scopedPriceRules.categoryId, [...categoryIds])) : undefined,
    ].filter((c): c is SQL => c !== undefined);
    if (!wanted.length) return [];
    const rows = await exec.select().from(scopedPriceRules).where(and(eq(scopedPriceRules.accountId, accountId), or(...wanted)));
    return rows.map((r) => toScopedView(r));
  }

  async replaceScopedRules(exec: Executor, accountId: number, rules: readonly ScopedPriceRuleView[]): Promise<void> {
    await exec.delete(scopedPriceRules).where(eq(scopedPriceRules.accountId, accountId));
    for (let i = 0; i < rules.length; i += 500) {
      await exec.insert(scopedPriceRules).values(
        rules.slice(i, i + 500).map((r) => ({
          accountId,
          scope: r.scope,
          skillId: r.skillId,
          skillSetId: r.skillSetId,
          categoryId: r.categoryId,
          label: r.label,
          projectType: r.projectType,
          currencyCode: r.currencyCode,
          budgetMin: numberToNumeric(r.budgetMin),
          budgetMax: numberToNumeric(r.budgetMax),
          price: numberToNumeric(r.price),
        })),
      );
    }
  }

  /** The ids of the account's live (not deleted) skill sets that hold each of these skills, lowest id first. */
  async skillSetsOfSkills(exec: Executor, accountId: number, skillIds: readonly number[]): Promise<Map<number, number[]>> {
    const out = new Map<number, number[]>();
    if (!skillIds.length) return out;
    const rows = await exec
      .select({ skillId: skillSetItems.skillId, setId: skillSets.id })
      .from(skillSetItems)
      .innerJoin(skillSets, eq(skillSets.id, skillSetItems.skillSetId))
      .where(and(eq(skillSets.accountId, accountId), isNull(skillSets.deletedAt), inArray(skillSetItems.skillId, [...skillIds])))
      .orderBy(asc(skillSets.id));
    for (const r of rows) out.set(r.skillId, [...(out.get(r.skillId) ?? []), r.setId]);
    return out;
  }

  /** The current names of the account's live skill sets among these ids; a set that is deleted or belongs to another account is absent. */
  async skillSetNames(exec: Executor, accountId: number, ids: readonly number[]): Promise<Map<number, string>> {
    if (!ids.length) return new Map();
    const rows = await exec.select({ id: skillSets.id, name: skillSets.name }).from(skillSets).where(and(eq(skillSets.accountId, accountId), isNull(skillSets.deletedAt), inArray(skillSets.id, [...ids])));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** The category of each of these skills, for the skills whose category is known. */
  async categoriesOfSkills(exec: Executor, skillIds: readonly number[]): Promise<Map<number, number>> {
    if (!skillIds.length) return new Map();
    const rows = await exec.select({ skillId: skillCategories.skillId, categoryId: skillCategories.categoryId }).from(skillCategories).where(inArray(skillCategories.skillId, [...skillIds]));
    return new Map(rows.map((r) => [r.skillId, r.categoryId]));
  }

  async listCategories(exec: Executor): Promise<CategoriesView> {
    const rows = await exec
      .select({ id: skillCategories.categoryId, name: sql<string>`min(${skillCategories.categoryName})`, skillCount: sql<number>`count(*)::int`, syncedAt: sql<string>`max(${skillCategories.syncedAt})` })
      .from(skillCategories)
      .groupBy(skillCategories.categoryId)
      .orderBy(sql`lower(min(${skillCategories.categoryName}))`);
    const latest = rows.reduce<Date | null>((a, r) => (a === null || new Date(r.syncedAt) > a ? new Date(r.syncedAt) : a), null);
    return { syncedAt: latest ? latest.toISOString() : null, categories: rows.map((r) => ({ id: Number(r.id), name: r.name, skillCount: r.skillCount })) };
  }

  /**
   * Replaces the whole skill-to-category cache. One transaction, serialised by an advisory lock so two refreshes at once
   * cannot interleave (the second waits, then replaces the first's rows).
   */
  async replaceCategories(exec: Executor, rows: readonly { skillId: number; categoryId: number; categoryName: string }[], now: Date): Promise<void> {
    await exec.execute(sql`select pg_advisory_xact_lock(hashtext('skill_categories'))`);
    await exec.delete(skillCategories);
    for (let i = 0; i < rows.length; i += 1000) {
      await exec.insert(skillCategories).values(rows.slice(i, i + 1000).map((r) => ({ skillId: r.skillId, categoryId: r.categoryId, categoryName: r.categoryName, syncedAt: now })));
    }
  }

  /** The name of a cached category, or null when there is no such category in the cache. */
  async categoryName(exec: Executor, categoryId: number): Promise<string | null> {
    const [row] = await exec.select({ name: skillCategories.categoryName }).from(skillCategories).where(eq(skillCategories.categoryId, categoryId)).limit(1);
    return row?.name ?? null;
  }
}
