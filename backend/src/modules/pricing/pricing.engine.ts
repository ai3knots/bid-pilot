// Pure pricing and period rules. No database, no network, no clock: randomness is injected so tests are exact.
// Rules: PRD FR-100 to FR-105 and FR-110 to FR-112. All user-configured money is USD; a project's own amounts are in
// its own currency, converted with `exchangeRate` (USD = amount x rate), as every project carries (PRD FR-093).

import type { Rng } from "../../shared/domain/random.js";

export interface FixedPriceRule {
  projectType: "fixed" | "hourly";
  budgetMinUsd: number;
  budgetMaxUsd: number;
  priceUsd: number;
}

/** A fixed price in one currency for a budget range in that currency (amounts are NOT USD). */
export interface CurrencyPriceRule {
  projectType: "fixed" | "hourly";
  currencyCode: string;
  budgetMin: number;
  budgetMax: number;
  price: number;
}

export interface PriceSettings {
  lowerPct: number;
  higherPct: number;
}

/** Fixed prices of one kind (a skill's, a category's), in the two forms the account-wide ones take. */
export interface FixedPriceSet {
  /** Ranges written in USD: they match a project of any currency by converting its budget. */
  usd: readonly FixedPriceRule[];
  /** Ranges written in one currency: they match only a project in that currency, and the price is used as written. */
  currency: readonly CurrencyPriceRule[];
}

/**
 * The fixed prices set for the skill a bid is built around, for the skill sets that hold that skill (all of their rows pooled), and
 * for that skill's category. Any may be absent.
 */
export interface ScopedPriceSets {
  skill?: FixedPriceSet | undefined;
  skillSet?: FixedPriceSet | undefined;
  category?: FixedPriceSet | undefined;
}

export interface ProjectBudget {
  type: "fixed" | "hourly";
  /** In the project's own currency. */
  min: number;
  max: number;
  /** USD per one unit of the project's currency. */
  exchangeRate: number;
  /** The project's own currency, so a rule written in that currency can apply. Without it only USD rules and the formula do. */
  currencyCode?: string | undefined;
}

/** The amounts Freelancer allows for this project, from the bid-info call (project currency). */
export interface BidBounds {
  minimum: number;
  maximum: number;
}

/** Where a price came from, in the order they are tried. */
export type PriceSource = "skill_rule" | "skill_set_rule" | "category_rule" | "currency_rule" | "fixed_rule" | "formula";

export interface PriceResult {
  /** Amount to bid, in the project's currency, rounded to 2 decimals and inside the allowed bounds. */
  amount: number;
  amountUsd: number;
  source: PriceSource;
  /** True when the computed price had to be moved into the allowed range. */
  clamped: boolean;
}

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const EPS = 1e-6;

/**
 * The fixed price a set holds for this project, in USD, or null when none applies. A price written in the project's own
 * currency, for a range in that currency that contains the budget, comes first (the narrowest such range if several) and is
 * used as written: no conversion, so a rupee price stays the rupee price. Otherwise a USD price whose range contains the
 * project's budget in USD (again the narrowest). A rule applies only to the same type of project.
 */
function fixedPriceIn(set: FixedPriceSet, budget: ProjectBudget, minUsd: number, maxUsd: number): { amountUsd: number; own: boolean } | null {
  const own = budget.currencyCode?.toUpperCase();
  const ownRule = own
    ? set.currency
        .filter((r) => r.projectType === budget.type && r.currencyCode.toUpperCase() === own && r.budgetMin <= budget.min + EPS && budget.max <= r.budgetMax + EPS)
        .sort((a, b) => a.budgetMax - a.budgetMin - (b.budgetMax - b.budgetMin) || a.budgetMin - b.budgetMin)[0]
    : undefined;
  if (ownRule) return { amountUsd: ownRule.price * budget.exchangeRate, own: true };
  const usdRule = set.usd
    .filter((r) => r.projectType === budget.type && r.budgetMinUsd <= minUsd + EPS && maxUsd <= r.budgetMaxUsd + EPS)
    .sort((a, b) => a.budgetMaxUsd - a.budgetMinUsd - (b.budgetMaxUsd - b.budgetMinUsd) || a.budgetMinUsd - b.budgetMinUsd)[0];
  return usdRule ? { amountUsd: usdRule.priceUsd, own: false } : null;
}

/**
 * Picks the price for a project, trying these in order and using the first that applies:
 *  1. A fixed price set for the skill the bid is built around (`scoped.skill`), for a range that contains the project's budget.
 *  2. A fixed price set for a skill set that holds that skill (`scoped.skillSet`): one price list for every skill in the set.
 *  3. A fixed price set for that skill's category (`scoped.category`).
 *  4. The account-wide fixed prices: first one written in the project's own currency, then one written in USD.
 *     (The PRD does not define how a project's range is matched to a predefined range; containment is the assumption.)
 *  5. The formula: base is the average of the budget range, and the bid is drawn between base x lowerPct and base x
 *     higherPct (equal percentages give one exact price).
 * The result is converted back to the project's currency and clamped into the allowed bid range (FR-105).
 */
export function computeBidPrice(
  budget: ProjectBudget,
  settings: PriceSettings,
  rules: readonly FixedPriceRule[],
  bounds: BidBounds = { minimum: budget.min, maximum: budget.max },
  rng: Rng = Math.random,
  currencyRules: readonly CurrencyPriceRule[] = [],
  scoped: ScopedPriceSets = {},
): PriceResult {
  if (!(budget.exchangeRate > 0) || !Number.isFinite(budget.exchangeRate)) throw new PricingError("project has no usable exchange rate");
  if (!Number.isFinite(budget.min) || !Number.isFinite(budget.max) || budget.min > budget.max) throw new PricingError("project budget is invalid");
  if (bounds.minimum > bounds.maximum) throw new PricingError("allowed bid range is invalid");

  const minUsd = budget.min * budget.exchangeRate;
  const maxUsd = budget.max * budget.exchangeRate;

  const viaSkill = scoped.skill ? fixedPriceIn(scoped.skill, budget, minUsd, maxUsd) : null;
  const viaSkillSet = viaSkill || !scoped.skillSet ? null : fixedPriceIn(scoped.skillSet, budget, minUsd, maxUsd);
  const viaCategory = viaSkill || viaSkillSet || !scoped.category ? null : fixedPriceIn(scoped.category, budget, minUsd, maxUsd);
  const global = viaSkill || viaSkillSet || viaCategory ? null : fixedPriceIn({ usd: rules, currency: currencyRules }, budget, minUsd, maxUsd);

  let amountUsd: number;
  let source: PriceSource;
  if (viaSkill) {
    amountUsd = viaSkill.amountUsd;
    source = "skill_rule";
  } else if (viaSkillSet) {
    amountUsd = viaSkillSet.amountUsd;
    source = "skill_set_rule";
  } else if (viaCategory) {
    amountUsd = viaCategory.amountUsd;
    source = "category_rule";
  } else if (global) {
    amountUsd = global.amountUsd;
    source = global.own ? "currency_rule" : "fixed_rule";
  } else {
    const base = (minUsd + maxUsd) / 2;
    const lower = (base * settings.lowerPct) / 100;
    const upper = (base * settings.higherPct) / 100;
    amountUsd = lower + rng() * (upper - lower);
    source = "formula";
  }

  const inProjectCurrency = amountUsd / budget.exchangeRate;
  const clampedAmount = Math.min(Math.max(inProjectCurrency, bounds.minimum), bounds.maximum);
  const amount = round2(clampedAmount);
  return {
    amount,
    amountUsd: round2(amount * budget.exchangeRate),
    source,
    clamped: Math.abs(clampedAmount - inProjectCurrency) > EPS,
  };
}

export interface PeriodRule {
  lowerPriceUsd: number;
  higherPriceUsd: number;
  days: number;
}

/**
 * Bid period in days for a price in USD (FR-110, FR-111). The narrowest matching row wins, then the lowest start;
 * a price matching no row gets the default period.
 */
export function resolvePeriod(priceUsd: number, rules: readonly PeriodRule[], defaultDays: number): { days: number; source: "rule" | "default" } {
  const match = rules
    .filter((r) => r.lowerPriceUsd <= priceUsd + EPS && priceUsd <= r.higherPriceUsd + EPS)
    .sort((a, b) => a.higherPriceUsd - a.lowerPriceUsd - (b.higherPriceUsd - b.lowerPriceUsd) || a.lowerPriceUsd - b.lowerPriceUsd)[0];
  return match ? { days: match.days, source: "rule" } : { days: defaultDays, source: "default" };
}
