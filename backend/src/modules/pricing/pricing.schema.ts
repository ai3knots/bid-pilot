import { sql } from "drizzle-orm";
import { bigint, check, index, integer, numeric, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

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
