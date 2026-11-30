export interface PricingSettingsView {
  lowerPct: number;
  higherPct: number;
  defaultPeriodDays: number;
}

export interface PriceRuleView {
  projectType: "fixed" | "hourly";
  budgetMinUsd: number;
  budgetMaxUsd: number;
  priceUsd: number;
}

export interface PeriodRuleView {
  lowerPriceUsd: number;
  higherPriceUsd: number;
  days: number;
}

/** A fixed price in the project's own currency for a budget range in that currency. */
export interface CurrencyPriceRuleView {
  projectType: "fixed" | "hourly";
  currencyCode: string;
  budgetMin: number;
  budgetMax: number;
  price: number;
}

/**
 * A fixed price for one skill, one skill set or one category, for a budget range in one currency (amounts are in `currencyCode`; a
 * USD row also matches projects in other currencies by conversion). `label` is the skill, skill set or category name.
 */
export interface ScopedPriceRuleView {
  scope: "skill" | "skill_set" | "category";
  skillId: number | null;
  skillSetId: number | null;
  categoryId: number | null;
  label: string;
  projectType: "fixed" | "hourly";
  currencyCode: string;
  budgetMin: number;
  budgetMax: number;
  price: number;
}

/** The cached categories, with how many skills each holds. `syncedAt` is null until they were loaded from Freelancer. */
export interface CategoriesView {
  syncedAt: string | null;
  categories: { id: number; name: string; skillCount: number }[];
}

/** Reads Freelancer's categories with an account's token. Bound in the container, so this module never touches the accounts module. */
export interface CategorySource {
  load(accountId: number): Promise<{ categories: { id: number; name: string; skillIds: number[] }[]; unreadable: number }>;
}

/** One of the budget ranges Freelancer groups projects into, with the range in each currency it is shown in. */
export interface BudgetTier {
  key: string;
  projectType: "fixed" | "hourly";
  label: string;
  ranges: Record<string, { min: number; max: number }>;
}

/** Writes a tier from groups of currencies that share a range: { "USD AUD CAD": [10, 30], GBP: [10, 20] }. */
function tier(key: string, projectType: "fixed" | "hourly", label: string, groups: Record<string, [number, number]>): BudgetTier {
  const ranges: BudgetTier["ranges"] = {};
  for (const [codes, [min, max]] of Object.entries(groups)) for (const code of codes.split(" ")) ranges[code] = { min, max };
  return { key, projectType, label, ranges };
}

/**
 * The predefined budget ranges, as the reference product lists them (Freelancer's own documentation does not publish them,
 * and BidPilot has not checked them against the API). They only help fill in prices: a rule applies by the project's
 * actual budget, not by tier name.
 */
export const BUDGET_TIERS: readonly BudgetTier[] = [
  tier("fixed_micro", "fixed", "Micro project", { "USD AUD CAD": [10, 30], GBP: [10, 20], EUR: [8, 30], INR: [600, 1500], NZD: [14, 30], SGD: [12, 30], HKD: [80, 240] }),
  tier("fixed_simple", "fixed", "Simple project", { "USD EUR AUD CAD NZD SGD": [30, 250], GBP: [20, 250], INR: [1500, 12_500], HKD: [240, 2000] }),
  tier("fixed_very_small", "fixed", "Very small project", { "USD GBP EUR AUD CAD NZD SGD": [250, 750], INR: [12_500, 37_500], HKD: [2000, 6000] }),
  tier("fixed_small", "fixed", "Small project", { "USD GBP EUR AUD CAD NZD SGD": [750, 1500], INR: [37_500, 75_000], HKD: [6000, 12_000] }),
  tier("fixed_medium", "fixed", "Medium project", { "USD GBP EUR AUD CAD NZD SGD": [1500, 3000], INR: [75_000, 150_000], HKD: [12_000, 24_000] }),
  tier("fixed_large", "fixed", "Large project", { "USD GBP EUR AUD CAD NZD SGD": [3000, 5000], INR: [150_000, 250_000], HKD: [24_000, 40_000] }),
  tier("fixed_larger", "fixed", "Larger project", { "USD GBP EUR AUD CAD NZD SGD": [5000, 10_000], INR: [250_000, 500_000], HKD: [40_000, 80_000] }),
  tier("fixed_very_large", "fixed", "Very large project", { "USD GBP EUR AUD CAD NZD SGD": [10_000, 20_000], INR: [500_000, 1_000_000], HKD: [80_000, 160_000] }),
  tier("fixed_huge", "fixed", "Huge project", { "USD GBP EUR AUD CAD NZD SGD": [20_000, 50_000], INR: [1_000_000, 2_500_000], HKD: [160_000, 400_000] }),
  tier("hourly_basic", "hourly", "Basic", { "USD AUD CAD": [2, 8], GBP: [2, 5], EUR: [2, 6], INR: [100, 400], "NZD SGD": [3, 10], HKD: [16, 65] }),
  tier("hourly_moderate", "hourly", "Moderate", { "USD AUD CAD": [8, 15], GBP: [5, 10], EUR: [6, 12], INR: [400, 750], "NZD SGD": [10, 20], HKD: [65, 115] }),
  tier("hourly_standard", "hourly", "Standard", { "USD AUD CAD": [15, 25], GBP: [10, 15], EUR: [12, 18], INR: [750, 1250], "NZD SGD": [20, 30], HKD: [115, 200] }),
  tier("hourly_skilled", "hourly", "Skilled", { "USD AUD CAD": [25, 50], GBP: [18, 36], EUR: [18, 36], INR: [1250, 2500], "NZD SGD": [30, 60], HKD: [200, 400] }),
];
