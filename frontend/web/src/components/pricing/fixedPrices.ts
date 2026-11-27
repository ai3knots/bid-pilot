import type { BudgetTier } from "@/api/types";

/** Currencies Freelancer's budget tiers are published in. */
export const CURRENCIES = ["USD", "GBP", "EUR", "AUD", "CAD", "INR", "NZD", "SGD", "HKD"] as const;
export type ProjectType = "fixed" | "hourly";
export type Preset = "lowest" | "average" | "highest";
export const PRESETS: { value: Preset; label: string }[] = [
  { value: "lowest", label: "Lowest" },
  { value: "average", label: "Average" },
  { value: "highest", label: "Highest" },
];

/** One fixed price for a budget range: the same shape whether it is account-wide or set for a skill or a category. */
export interface FixedRule {
  projectType: ProjectType;
  currencyCode: string;
  min: number;
  max: number;
  price: number;
}

/** One input of the grid: a budget range of a tier, for one currency or for the currencies that share that range. */
export interface Cell {
  codes: string[];
  min: number;
  max: number;
}

/**
 * Applies a change to the saved rules and saves it. Saves run one after another, each starting from what the one before left, so
 * quick edits never overwrite each other.
 */
export type Commit = (mutate: (current: FixedRule[]) => FixedRule[], message?: string) => Promise<unknown>;

export const rangeKey = (r: Pick<FixedRule, "projectType" | "currencyCode" | "min" | "max">) => `${r.projectType}:${r.currencyCode}:${r.min}:${r.max}`;

export const order = (a: FixedRule, b: FixedRule) =>
  (a.currencyCode === "USD" ? 0 : 1) - (b.currencyCode === "USD" ? 0 : 1) || a.currencyCode.localeCompare(b.currencyCode) || a.projectType.localeCompare(b.projectType) || a.min - b.min || a.max - b.max;

const codeOrder = (a: string, b: string) => {
  const x = CURRENCIES.indexOf(a as (typeof CURRENCIES)[number]);
  const y = CURRENCIES.indexOf(b as (typeof CURRENCIES)[number]);
  return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
};

/** Drops a second rule for the same type, currency and range: the server refuses duplicates. */
export function unique<T extends FixedRule>(rules: readonly T[]): T[] {
  const seen = new Set<string>();
  return rules.filter((r) => (seen.has(rangeKey(r)) ? false : (seen.add(rangeKey(r)), true)));
}

/** The inputs a tier has: one per currency when a currency is chosen, else one per set of currencies that share the range. */
export function cellsOf(tier: BudgetTier, currency: string): Cell[] {
  if (currency !== "all") {
    const r = tier.ranges[currency];
    return r ? [{ codes: [currency], min: r.min, max: r.max }] : [];
  }
  const groups = new Map<string, Cell>();
  for (const [code, r] of Object.entries(tier.ranges)) {
    const key = `${r.min}-${r.max}`;
    const g = groups.get(key);
    if (g) g.codes.push(code);
    else groups.set(key, { codes: [code], min: r.min, max: r.max });
  }
  return [...groups.values()].map((g) => ({ ...g, codes: g.codes.sort(codeOrder) })).sort((a, b) => codeOrder(a.codes[0] ?? "", b.codes[0] ?? ""));
}

export const inCell = (r: FixedRule, type: ProjectType, c: Cell) => r.projectType === type && c.codes.includes(r.currencyCode) && r.min === c.min && r.max === c.max;
export const priceIn = (rules: readonly FixedRule[], type: ProjectType, c: Cell): number | null => rules.find((r) => inCell(r, type, c))?.price ?? null;
export const presetPrice = (c: Cell, preset: Preset) => Math.max(1, Math.round((preset === "lowest" ? c.min : preset === "highest" ? c.max : (c.min + c.max) / 2) * 100) / 100);
export const plain = (n: number) => n.toLocaleString("en-US");

/** The new rules after setting (or, with null, removing) the price of one cell. */
export const withCell = (rules: readonly FixedRule[], type: ProjectType, c: Cell, price: number | null): FixedRule[] => {
  const rest = rules.filter((r) => !inCell(r, type, c));
  return price === null ? rest : [...rest, ...c.codes.map((code) => ({ projectType: type, currencyCode: code, min: c.min, max: c.max, price }))];
};
