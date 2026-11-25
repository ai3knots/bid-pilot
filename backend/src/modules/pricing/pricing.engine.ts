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

export interface PriceResult {
  /** Amount to bid, in the project's currency, rounded to 2 decimals and inside the allowed bounds. */
  amount: number;
  amountUsd: number;
  source: "currency_rule" | "fixed_rule" | "formula";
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
 * Picks the price for a project.
 *  0. A fixed price written in the project's own currency, for a range in that currency that contains the budget, wins over
 *     everything (the narrowest such range if several). It is used as written: no conversion, so a rupee price stays the
 *     rupee price.
 *  1. A fixed price for a budget range wins over the formula. A rule matches when the project's budget (in USD) lies
 *     inside the rule's range; the narrowest matching rule wins. (The PRD does not define how a project's range is
 *     matched to a predefined range; containment is the assumption.)
 *  2. Otherwise the formula: base is the average of the budget range, and the bid is drawn between
 *     base x lowerPct and base x higherPct (equal percentages give one exact price).
 *  3. The result is converted back to the project's currency and clamped into the allowed bid range (FR-105).
 */
export function computeBidPrice(
  budget: ProjectBudget,
  settings: PriceSettings,
  rules: readonly FixedPriceRule[],
  bounds: BidBounds = { minimum: budget.min, maximum: budget.max },
  rng: Rng = Math.random,
  currencyRules: readonly CurrencyPriceRule[] = [],
): PriceResult {
  if (!(budget.exchangeRate > 0) || !Number.isFinite(budget.exchangeRate)) throw new PricingError("project has no usable exchange rate");
  if (!Number.isFinite(budget.min) || !Number.isFinite(budget.max) || budget.min > budget.max) throw new PricingError("project budget is invalid");
  if (bounds.minimum > bounds.maximum) throw new PricingError("allowed bid range is invalid");

  const minUsd = budget.min * budget.exchangeRate;
  const maxUsd = budget.max * budget.exchangeRate;

  const own = budget.currencyCode?.toUpperCase();
  const ownRule = own
    ? currencyRules
        .filter((r) => r.projectType === budget.type && r.currencyCode.toUpperCase() === own && r.budgetMin <= budget.min + EPS && budget.max <= r.budgetMax + EPS)
        .sort((a, b) => a.budgetMax - a.budgetMin - (b.budgetMax - b.budgetMin) || a.budgetMin - b.budgetMin)[0]
    : undefined;

  const matching = rules
    .filter((r) => r.projectType === budget.type && r.budgetMinUsd <= minUsd + EPS && maxUsd <= r.budgetMaxUsd + EPS)
    .sort((a, b) => a.budgetMaxUsd - a.budgetMinUsd - (b.budgetMaxUsd - b.budgetMinUsd) || a.budgetMinUsd - b.budgetMinUsd);

  let amountUsd: number;
  let source: PriceResult["source"];
  const rule = matching[0];
  if (ownRule) {
    amountUsd = ownRule.price * budget.exchangeRate;
    source = "currency_rule";
  } else if (rule) {
    amountUsd = rule.priceUsd;
    source = "fixed_rule";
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
