import { sql } from "drizzle-orm";
import { bigint, check, index, integer, numeric, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import { skillSets } from "../skill-sets/skillSets.schema.js";

/** Formula pricing and the default bid period, one row per account (PRD FR-102, FR-111). All money is in USD. */
export const pricingSettings = pgTable(
  "pricing_settings",
  {
    accountId: bigint("account_id", { mode: "number" })
      .primaryKey()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    /** lower_bid = base x lowerPct / 100 and upper_bid = base x higherPct / 100, where base is the budget midpoint. */
    lowerPct: integer("lower_pct").notNull().default(100),
    higherPct: integer("higher_pct").notNull().default(100),
    /** Used when the bid price matches no period rule (FR-111). */
    defaultPeriodDays: integer("default_period_days").notNull().default(7),
    ...timestamps,
  },
  (t) => [
    check("pricing_pct_chk", sql`${t.lowerPct} between 1 and 1000 and ${t.higherPct} between 1 and 1000 and ${t.lowerPct} <= ${t.higherPct}`),
    check("pricing_period_chk", sql`${t.defaultPeriodDays} between 1 and 365`),
  ],
);

/** A fixed price for a budget range (FR-101 mode 1). A fixed price wins over the formula (business rules). */
export const priceRules = pgTable(
  "price_rules",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    projectType: text("project_type", { enum: ["fixed", "hourly"] }).notNull(),
    budgetMinUsd: numeric("budget_min_usd", { precision: 12, scale: 2 }).notNull(),
    budgetMaxUsd: numeric("budget_max_usd", { precision: 12, scale: 2 }).notNull(),
    priceUsd: numeric("price_usd", { precision: 12, scale: 2 }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("price_rules_range_uq").on(t.accountId, t.projectType, t.budgetMinUsd, t.budgetMaxUsd),
    check("price_rules_type_chk", sql`${t.projectType} in ('fixed', 'hourly')`),
    check("price_rules_range_chk", sql`${t.budgetMinUsd} >= 0 and ${t.budgetMinUsd} <= ${t.budgetMaxUsd} and ${t.priceUsd} > 0`),
  ],
);

/** Rows of lower price, higher price and bid period in days (FR-110). */
export const periodRules = pgTable(
  "period_rules",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    lowerPriceUsd: numeric("lower_price_usd", { precision: 12, scale: 2 }).notNull(),
    higherPriceUsd: numeric("higher_price_usd", { precision: 12, scale: 2 }).notNull(),
    days: integer("days").notNull(),
    ...timestamps,
  },
  (t) => [
    index("period_rules_account_idx").on(t.accountId, t.lowerPriceUsd),
    check("period_rules_range_chk", sql`${t.lowerPriceUsd} >= 0 and ${t.lowerPriceUsd} <= ${t.higherPriceUsd}`),
    check("period_rules_days_chk", sql`${t.days} between 1 and 365`),
  ],
);

/**
 * A fixed price in the project's own currency for a budget range in that currency, for the people who think in rupees or
 * pounds rather than dollars. It wins over a USD rule and over the formula. Amounts here are in `currencyCode`, not USD.
 */
export const currencyPriceRules = pgTable(
  "currency_price_rules",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    projectType: text("project_type", { enum: ["fixed", "hourly"] }).notNull(),
    currencyCode: text("currency_code").notNull(),
    budgetMin: numeric("budget_min", { precision: 14, scale: 2 }).notNull(),
    budgetMax: numeric("budget_max", { precision: 14, scale: 2 }).notNull(),
    price: numeric("price", { precision: 14, scale: 2 }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("currency_price_rules_range_uq").on(t.accountId, t.projectType, t.currencyCode, t.budgetMin, t.budgetMax),
    check("currency_price_rules_type_chk", sql`${t.projectType} in ('fixed', 'hourly')`),
    check("currency_price_rules_code_chk", sql`${t.currencyCode} ~ '^[A-Z]{3}$'`),
    check("currency_price_rules_range_chk", sql`${t.budgetMin} >= 0 and ${t.budgetMin} <= ${t.budgetMax} and ${t.price} > 0`),
  ],
);

/**
 * A fixed price for one skill, one skill set or one category, for a budget range in one currency: the same kind of rule as the
 * account-wide fixed prices, but for bids built around that skill, around any skill that is in that skill set right now, or
 * around any skill of that category. These are tried before the account-wide fixed prices and the formula: the skill's own
 * first, then its skill set's, then its category's. A skill set's rules follow the set: a skill added to the set is priced by
 * them from the next bid. A USD row matches a project of any currency by converting its budget; a row in another currency
 * matches only a project in that currency and is used as written. `label` is the skill or category name when the rule was
 * saved, so the page can show it without a lookup (a skill set's name is read from the set).
 */
export const scopedPriceRules = pgTable(
  "scoped_price_rules",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: ["skill", "skill_set", "category"] }).notNull(),
    skillId: bigint("skill_id", { mode: "number" }),
    skillSetId: bigint("skill_set_id", { mode: "number" }).references(() => skillSets.id, { onDelete: "cascade" }),
    categoryId: bigint("category_id", { mode: "number" }),
    label: text("label").notNull(),
    projectType: text("project_type", { enum: ["fixed", "hourly"] }).notNull(),
    currencyCode: text("currency_code").notNull(),
    budgetMin: numeric("budget_min", { precision: 14, scale: 2 }).notNull(),
    budgetMax: numeric("budget_max", { precision: 14, scale: 2 }).notNull(),
    price: numeric("price", { precision: 14, scale: 2 }).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("scoped_price_rules_skill_uq").on(t.accountId, t.skillId, t.projectType, t.currencyCode, t.budgetMin, t.budgetMax).where(sql`${t.scope} = 'skill'`),
    uniqueIndex("scoped_price_rules_category_uq").on(t.accountId, t.categoryId, t.projectType, t.currencyCode, t.budgetMin, t.budgetMax).where(sql`${t.scope} = 'category'`),
    uniqueIndex("scoped_price_rules_skill_set_uq").on(t.accountId, t.skillSetId, t.projectType, t.currencyCode, t.budgetMin, t.budgetMax).where(sql`${t.scope} = 'skill_set'`),
    index("scoped_price_rules_account_idx").on(t.accountId, t.scope),
    index("scoped_price_rules_skill_set_idx").on(t.skillSetId).where(sql`${t.scope} = 'skill_set'`),
    check(
      "scoped_price_rules_scope_chk",
      sql`(${t.scope} = 'skill' and ${t.skillId} is not null and ${t.categoryId} is null and ${t.skillSetId} is null) or (${t.scope} = 'category' and ${t.categoryId} is not null and ${t.skillId} is null and ${t.skillSetId} is null) or (${t.scope} = 'skill_set' and ${t.skillSetId} is not null and ${t.skillId} is null and ${t.categoryId} is null)`,
    ),
    check("scoped_price_rules_type_chk", sql`${t.projectType} in ('fixed', 'hourly')`),
    check("scoped_price_rules_code_chk", sql`${t.currencyCode} ~ '^[A-Z]{3}$'`),
    check("scoped_price_rules_range_chk", sql`${t.budgetMin} >= 0 and ${t.budgetMin} <= ${t.budgetMax} and ${t.price} > 0`),
  ],
);

/**
 * Which Freelancer category each skill belongs to, read from Freelancer's categories list and kept here so a bid is priced
 * without a network call. The same for every account (it is Freelancer's catalogue), so it has no account id. Empty until
 * someone loads it from the Bid Price page; category rules simply do not apply until then.
 */
export const skillCategories = pgTable(
  "skill_categories",
  {
    skillId: bigint("skill_id", { mode: "number" }).primaryKey(),
    categoryId: bigint("category_id", { mode: "number" }).notNull(),
    categoryName: text("category_name").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("skill_categories_category_idx").on(t.categoryId)],
);
