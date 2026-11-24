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
