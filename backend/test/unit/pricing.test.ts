import { describe, expect, it } from "vitest";
import { PricingError, computeBidPrice, resolvePeriod, type CurrencyPriceRule, type FixedPriceRule, type FixedPriceSet, type ProjectBudget, type ScopedPriceSets } from "../../src/modules/pricing/index.js";
import { seededRng } from "../../src/shared/domain/random.js";

const usd = (min: number, max: number, type: "fixed" | "hourly" = "fixed"): ProjectBudget => ({ type, min, max, exchangeRate: 1 });
const zero = () => 0;
const nearOne = () => 0.999999999;

describe("computeBidPrice: PRD acceptance examples (budget 250 to 750 USD)", () => {
  it("100/100 gives the average, 500", () => {
    expect(computeBidPrice(usd(250, 750), { lowerPct: 100, higherPct: 100 }, []).amount).toBe(500);
  });

  it("70/90 stays between 350 and 450 (cheap)", () => {
    const s = { lowerPct: 70, higherPct: 90 };
    expect(computeBidPrice(usd(250, 750), s, [], undefined, zero).amount).toBe(350);
    expect(computeBidPrice(usd(250, 750), s, [], undefined, () => 0.5).amount).toBe(400);
    expect(computeBidPrice(usd(250, 750), s, [], undefined, nearOne).amount).toBeCloseTo(450, 1);
  });

  it("110/130 stays between 550 and 650 (expensive) and 70/130 between 350 and 650 (random)", () => {
    expect(computeBidPrice(usd(250, 750), { lowerPct: 110, higherPct: 130 }, [], { minimum: 0, maximum: 10_000 }, zero).amount).toBe(550);
    expect(computeBidPrice(usd(250, 750), { lowerPct: 70, higherPct: 130 }, [], { minimum: 0, maximum: 10_000 }, zero).amount).toBe(350);
    expect(computeBidPrice(usd(250, 750), { lowerPct: 70, higherPct: 130 }, [], { minimum: 0, maximum: 10_000 }, nearOne).amount).toBeCloseTo(650, 1);
  });

  it("any random draw lands inside the configured band (500 seeds)", () => {
    const s = { lowerPct: 70, higherPct: 90 };
    for (let seed = 1; seed <= 500; seed++) {
      const { amount } = computeBidPrice(usd(250, 750), s, [], undefined, seededRng(seed));
      expect(amount).toBeGreaterThanOrEqual(350);
      expect(amount).toBeLessThanOrEqual(450);
    }
  });
});

describe("computeBidPrice: fixed price rules", () => {
  const rules: FixedPriceRule[] = [
    { projectType: "fixed", budgetMinUsd: 250, budgetMaxUsd: 750, priceUsd: 600 },
    { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 10_000, priceUsd: 180 },
    { projectType: "hourly", budgetMinUsd: 10, budgetMaxUsd: 30, priceUsd: 25 },
  ];
  const s = { lowerPct: 70, higherPct: 90 };

  it("a fixed price wins over the formula", () => {
    const r = computeBidPrice(usd(250, 750), s, rules);
    expect(r).toMatchObject({ amount: 600, source: "fixed_rule", clamped: false });
  });

  it("the narrowest matching rule wins", () => {
    expect(computeBidPrice(usd(300, 700), s, rules).amount).toBe(600);
    expect(computeBidPrice(usd(100, 200), s, rules).amount).toBe(180);
  });

  it("a fixed price outside the allowed bid range is clamped into it", () => {
    const r = computeBidPrice(usd(100, 150), s, rules);
    expect(r).toMatchObject({ amount: 150, source: "fixed_rule", clamped: true });
  });

  it("rules only apply to their own project type", () => {
    expect(computeBidPrice(usd(10, 30, "hourly"), s, rules).amount).toBe(25);
    expect(computeBidPrice(usd(10, 30, "fixed"), s, rules.slice(0, 1)).source).toBe("formula");
  });

  it("falls back to the formula when no rule contains the project's budget", () => {
    expect(computeBidPrice(usd(250, 20_000), { lowerPct: 100, higherPct: 100 }, rules).source).toBe("formula");
  });
});

describe("computeBidPrice: currency and bounds", () => {
  it("works in the project's currency (EUR at 1.08 USD)", () => {
    const eur: ProjectBudget = { type: "fixed", min: 100, max: 300, exchangeRate: 1.08 };
    const r = computeBidPrice(eur, { lowerPct: 100, higherPct: 100 }, []);
    expect(r.amount).toBe(200); // the midpoint, in EUR
    expect(r.amountUsd).toBe(216);
  });

  it("converts a fixed USD price back to the project's currency", () => {
    const inr: ProjectBudget = { type: "fixed", min: 5000, max: 25_000, exchangeRate: 0.012 };
    const r = computeBidPrice(inr, { lowerPct: 100, higherPct: 100 }, [{ projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 1000, priceUsd: 120 }]);
    expect(r.amount).toBe(10_000);
  });

  it("clamps into the allowed bid range and says so (FR-105)", () => {
    const high = computeBidPrice(usd(250, 750), { lowerPct: 200, higherPct: 200 }, [], { minimum: 250, maximum: 750 });
    expect(high).toMatchObject({ amount: 750, clamped: true });
    const low = computeBidPrice(usd(250, 750), { lowerPct: 10, higherPct: 10 }, [], { minimum: 250, maximum: 750 });
    expect(low).toMatchObject({ amount: 250, clamped: true });
  });

  it("never leaves the allowed range, whatever the settings (500 seeds)", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rng = seededRng(seed);
      const lower = 1 + Math.floor(rng() * 400);
      const higher = lower + Math.floor(rng() * 600);
      const budget: ProjectBudget = { type: "fixed", min: 50 + Math.floor(rng() * 500), max: 600 + Math.floor(rng() * 5000), exchangeRate: 0.5 + rng() * 2 };
      const bounds = { minimum: budget.min, maximum: budget.max };
      const { amount } = computeBidPrice(budget, { lowerPct: lower, higherPct: higher }, [], bounds, rng);
      expect(amount).toBeGreaterThanOrEqual(bounds.minimum);
      expect(amount).toBeLessThanOrEqual(bounds.maximum);
    }
  });

  it("defaults the allowed range to the project's own budget range", () => {
    expect(computeBidPrice(usd(250, 750), { lowerPct: 500, higherPct: 500 }, []).amount).toBe(750);
  });

  it("rounds to two decimals", () => {
    const r = computeBidPrice({ type: "fixed", min: 10, max: 11, exchangeRate: 1 }, { lowerPct: 100, higherPct: 100 }, []);
    expect(r.amount).toBe(10.5);
    expect(computeBidPrice({ type: "fixed", min: 1, max: 2, exchangeRate: 1 }, { lowerPct: 33, higherPct: 33 }, [], { minimum: 0, maximum: 5 }).amount).toBe(0.5);
  });

  it("rejects unusable input instead of producing a bad bid", () => {
    expect(() => computeBidPrice({ type: "fixed", min: 1, max: 2, exchangeRate: 0 }, { lowerPct: 100, higherPct: 100 }, [])).toThrow(PricingError);
    expect(() => computeBidPrice({ type: "fixed", min: 5, max: 2, exchangeRate: 1 }, { lowerPct: 100, higherPct: 100 }, [])).toThrow(PricingError);
    expect(() => computeBidPrice(usd(1, 2), { lowerPct: 100, higherPct: 100 }, [], { minimum: 9, maximum: 1 })).toThrow(PricingError);
  });
});

describe("resolvePeriod", () => {
  const rules = [
    { lowerPriceUsd: 0, higherPriceUsd: 100, days: 3 },
    { lowerPriceUsd: 101, higherPriceUsd: 500, days: 7 },
    { lowerPriceUsd: 0, higherPriceUsd: 1000, days: 14 },
  ];

  it("picks the narrowest matching row", () => {
    expect(resolvePeriod(50, rules, 5)).toEqual({ days: 3, source: "rule" });
    expect(resolvePeriod(300, rules, 5)).toEqual({ days: 7, source: "rule" });
    expect(resolvePeriod(800, rules, 5)).toEqual({ days: 14, source: "rule" });
  });

  it("includes both ends of a range", () => {
    expect(resolvePeriod(100, rules, 5).days).toBe(3);
    expect(resolvePeriod(500, rules, 5).days).toBe(7);
  });

  it("uses the default period when the price matches no range (PRD acceptance)", () => {
    expect(resolvePeriod(5000, rules, 5)).toEqual({ days: 5, source: "default" });
    expect(resolvePeriod(10, [], 9)).toEqual({ days: 9, source: "default" });
  });
});

describe("computeBidPrice: prices written in the project's own currency", () => {
  const inr = (min: number, max: number, type: "fixed" | "hourly" = "fixed"): ProjectBudget => ({ type, min, max, exchangeRate: 0.012, currencyCode: "INR" });
  const s = { lowerPct: 100, higherPct: 100 };
  const rule = (over: Partial<CurrencyPriceRule> = {}): CurrencyPriceRule => ({ projectType: "fixed", currencyCode: "INR", budgetMin: 12_500, budgetMax: 37_500, price: 20_000, ...over });

  it("uses the price as written, with no conversion, when a rule's range holds the budget", () => {
    const r = computeBidPrice(inr(12_500, 37_500), s, [], { minimum: 0, maximum: 1_000_000 }, zero, [rule()]);
    expect(r).toMatchObject({ amount: 20_000, source: "currency_rule", clamped: false });
    expect(r.amountUsd).toBeCloseTo(240, 2); // 20,000 rupees at 0.012
  });

  it("beats a USD rule and the formula", () => {
    const usdRule: FixedPriceRule = { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 100_000, priceUsd: 999 };
    expect(computeBidPrice(inr(12_500, 37_500), s, [usdRule], { minimum: 0, maximum: 1_000_000 }, zero, [rule()]).source).toBe("currency_rule");
  });

  it("falls back to the USD rules, then the formula, when no currency rule applies", () => {
    const usdRule: FixedPriceRule = { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 100_000, priceUsd: 300 };
    expect(computeBidPrice(inr(12_500, 37_500), s, [usdRule], { minimum: 0, maximum: 1_000_000 }, zero, [rule({ budgetMin: 100_000, budgetMax: 200_000 })]).source).toBe("fixed_rule");
    expect(computeBidPrice(inr(12_500, 37_500), s, [], { minimum: 0, maximum: 1_000_000 }, zero, [rule({ currencyCode: "GBP" })]).source).toBe("formula");
    expect(computeBidPrice(inr(12_500, 37_500), s, [], { minimum: 0, maximum: 1_000_000 }, zero, []).source).toBe("formula");
  });

  it("applies only to the same currency and the same project type, and ignores case", () => {
    const b = { minimum: 0, maximum: 1_000_000 };
    expect(computeBidPrice(inr(12_500, 37_500), s, [], b, zero, [rule({ projectType: "hourly" })]).source).toBe("formula");
    expect(computeBidPrice({ ...inr(12_500, 37_500), currencyCode: "inr" }, s, [], b, zero, [rule()]).source).toBe("currency_rule");
    expect(computeBidPrice({ type: "fixed", min: 12_500, max: 37_500, exchangeRate: 0.012 }, s, [], b, zero, [rule()]).source).toBe("formula"); // the project's currency is unknown
  });

  it("needs the whole budget range inside the rule's range, and takes the narrowest rule", () => {
    const b = { minimum: 0, maximum: 1_000_000 };
    expect(computeBidPrice(inr(12_500, 80_000), s, [], b, zero, [rule()]).source).toBe("formula"); // sticks out above
    const wide = rule({ budgetMin: 0, budgetMax: 100_000, price: 50_000 });
    expect(computeBidPrice(inr(12_500, 37_500), s, [], b, zero, [wide, rule()]).amount).toBe(20_000); // narrower wins
    expect(computeBidPrice(inr(12_500, 37_500), s, [], b, zero, [rule(), wide]).amount).toBe(20_000); // whatever the order
  });

  it("is still held inside the range Freelancer allows", () => {
    const r = computeBidPrice(inr(12_500, 37_500), s, [], { minimum: 25_000, maximum: 30_000 }, zero, [rule()]);
    expect(r).toMatchObject({ amount: 25_000, clamped: true, source: "currency_rule" });
  });
});

describe("computeBidPrice: the price order (skill price, category price, account-wide fixed price, formula)", () => {
  const settings = { lowerPct: 100, higherPct: 100 };
  const bounds = { minimum: 0, maximum: 1_000_000 };
  const fixedType = "fixed" as const;
  const usdRow = (min: number, max: number, price: number, projectType: "fixed" | "hourly" = fixedType): FixedPriceRule => ({ projectType, budgetMinUsd: min, budgetMaxUsd: max, priceUsd: price });
  const curRow = (currencyCode: string, min: number, max: number, price: number, projectType: "fixed" | "hourly" = fixedType): CurrencyPriceRule => ({ projectType, currencyCode, budgetMin: min, budgetMax: max, price });
  const set = (usd: FixedPriceRule[] = [], currency: CurrencyPriceRule[] = []): FixedPriceSet => ({ usd, currency });
  const global = [usdRow(250, 750, 450)];

  const price = (budget: ProjectBudget, scoped: ScopedPriceSets, rules: readonly FixedPriceRule[] = global, currencyRules: readonly CurrencyPriceRule[] = []) => computeBidPrice(budget, settings, rules, bounds, zero, currencyRules, scoped);

  it("uses the skill's price first, whatever the category and the account-wide prices say", () => {
    const r = price(usd(250, 750), { skill: set([usdRow(0, 1000, 900)]), category: set([usdRow(0, 1000, 700)]) });
    expect(r).toMatchObject({ amount: 900, source: "skill_rule" });
  });

  it("falls to the category's price when the skill has none that applies", () => {
    expect(price(usd(250, 750), { skill: set(), category: set([usdRow(0, 1000, 700)]) })).toMatchObject({ amount: 700, source: "category_rule" });
    // a skill price for another range, another project type or another currency does not apply, so the category's does
    expect(price(usd(250, 750), { skill: set([usdRow(1000, 2000, 900)]), category: set([usdRow(0, 1000, 700)]) })).toMatchObject({ source: "category_rule" });
    expect(price(usd(250, 750), { skill: set([usdRow(0, 1000, 900, "hourly")]), category: set([usdRow(0, 1000, 700)]) })).toMatchObject({ source: "category_rule" });
    const eur: ProjectBudget = { type: "fixed", min: 250, max: 750, exchangeRate: 1.1, currencyCode: "EUR" };
    expect(price(eur, { skill: set([], [curRow("GBP", 0, 1000, 900)]), category: set([usdRow(0, 1000, 700)]) })).toMatchObject({ source: "category_rule" });
  });

  it("a skill set's price comes after the skill's own price and before the category's", () => {
    const all = { skill: set([usdRow(0, 1000, 900)]), skillSet: set([usdRow(0, 1000, 800)]), category: set([usdRow(0, 1000, 700)]) };
    expect(price(usd(250, 750), all)).toMatchObject({ amount: 900, source: "skill_rule" });
    expect(price(usd(250, 750), { ...all, skill: set() })).toMatchObject({ amount: 800, source: "skill_set_rule" });
    expect(price(usd(250, 750), { ...all, skill: undefined })).toMatchObject({ amount: 800, source: "skill_set_rule" });
    // a skill set price for another range or project type does not apply, so the category's does
    expect(price(usd(250, 750), { skillSet: set([usdRow(1000, 2000, 800)]), category: set([usdRow(0, 1000, 700)]) })).toMatchObject({ amount: 700, source: "category_rule" });
    expect(price(usd(250, 750), { skillSet: set([usdRow(0, 1000, 800, "hourly")]) })).toMatchObject({ amount: 450, source: "fixed_rule" });
  });

  it("a skill set's price in the project's own currency is used as written, and the narrowest range among the pooled rows wins", () => {
    const inr: ProjectBudget = { type: "fixed", min: 12_500, max: 37_500, exchangeRate: 0.012, currencyCode: "INR" };
    expect(price(inr, { skillSet: set([usdRow(0, 1000, 300)], [curRow("INR", 10_000, 40_000, 30_000)]) })).toMatchObject({ amount: 30_000, source: "skill_set_rule" });
    // two sets that both hold the skill pool their rows: the tighter range decides
    expect(price(usd(250, 750), { skillSet: set([usdRow(0, 5000, 100), usdRow(200, 800, 600)]) })).toMatchObject({ amount: 600, source: "skill_set_rule" });
  });

  it("falls to the account-wide fixed price, then the formula, when neither a skill nor a category price applies", () => {
    expect(price(usd(250, 750), { skill: set(), category: set() })).toMatchObject({ amount: 450, source: "fixed_rule" });
    expect(price(usd(250, 750), {})).toMatchObject({ amount: 450, source: "fixed_rule" });
    expect(price(usd(250, 750), { skill: set([usdRow(1000, 2000, 900)]) }, [])).toMatchObject({ amount: 500, source: "formula" });
  });

  it("an account-wide price in the project's own currency still comes before the account-wide USD price", () => {
    const inr: ProjectBudget = { type: "fixed", min: 12_500, max: 37_500, exchangeRate: 0.012, currencyCode: "INR" };
    const r = price(inr, {}, [usdRow(100, 1000, 300)], [curRow("INR", 10_000, 40_000, 30_000)]);
    expect(r).toMatchObject({ amount: 30_000, source: "currency_rule" });
  });

  it("matches by whole-budget containment and the narrowest range wins within a skill's own prices", () => {
    const rows = set([usdRow(0, 2000, 800), usdRow(200, 800, 600)]);
    expect(price(usd(250, 750), { skill: rows })).toMatchObject({ amount: 600, source: "skill_rule" });
    expect(price(usd(100, 750), { skill: rows })).toMatchObject({ amount: 800, source: "skill_rule" }); // only the wide range contains it
    expect(price(usd(250, 2500), { skill: rows })).toMatchObject({ source: "formula" }); // no skill range and no account-wide range contains it
    expect(price(usd(250, 750), { skill: set([usdRow(1000, 2000, 900)]) })).toMatchObject({ source: "fixed_rule" }); // the skill has none that applies: the account-wide price
  });

  it("a skill price written in the project's own currency is used as written, and beats the skill's USD price", () => {
    const inr: ProjectBudget = { type: "fixed", min: 12_500, max: 37_500, exchangeRate: 0.012, currencyCode: "INR" };
    const r = price(inr, { skill: set([usdRow(0, 5000, 100)], [curRow("INR", 10_000, 40_000, 31_000)]) });
    expect(r).toMatchObject({ amount: 31_000, source: "skill_rule" });
  });

  it("a skill price written in USD matches a project in another currency by converting its budget", () => {
    const inr: ProjectBudget = { type: "fixed", min: 12_500, max: 37_500, exchangeRate: 0.012, currencyCode: "INR" }; // 150 to 450 USD
    const r = price(inr, { skill: set([usdRow(100, 500, 300)]) });
    expect(r).toMatchObject({ source: "skill_rule", amountUsd: 300 });
    expect(r.amount).toBe(25_000); // 300 USD back in rupees
    expect(price(inr, { skill: set([usdRow(200, 500, 300)]) }, [])).toMatchObject({ source: "formula" }); // 150 USD is below that range
  });

  it("a skill price in another currency never applies to a project in a different one", () => {
    const eur: ProjectBudget = { type: "fixed", min: 250, max: 750, exchangeRate: 1.1, currencyCode: "EUR" };
    expect(price(eur, { skill: set([], [curRow("GBP", 0, 1000, 999)]) }, [])).toMatchObject({ source: "formula" });
    expect(price(usd(250, 750), { skill: set([], [curRow("GBP", 0, 1000, 999)]) }, [])).toMatchObject({ source: "formula" });
  });

  it("holds the price inside the range Freelancer allows, and says so", () => {
    const r = computeBidPrice(usd(250, 750), settings, [], { minimum: 300, maximum: 600 }, zero, [], { skill: set([usdRow(0, 1000, 900)]) });
    expect(r).toMatchObject({ amount: 600, source: "skill_rule", clamped: true });
  });

  it("the formula is unchanged when there are no skill or category prices (PRD example 250 to 750 at 70 and 90 gives 350 to 450)", () => {
    expect(computeBidPrice(usd(250, 750), { lowerPct: 70, higherPct: 90 }, [], undefined, zero).amount).toBe(350);
    expect(computeBidPrice(usd(250, 750), { lowerPct: 70, higherPct: 90 }, [], undefined, nearOne).amount).toBeCloseTo(450, 1);
  });
});
