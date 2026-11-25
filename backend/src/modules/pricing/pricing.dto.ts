import { z } from "zod";

const usd = z.number().min(0).max(10_000_000).multipleOf(0.01);

export const pricingSettingsBody = z
  .object({
    lowerPct: z.number().int().min(1).max(1000),
    higherPct: z.number().int().min(1).max(1000),
    defaultPeriodDays: z.number().int().min(1).max(365),
  })
  .refine((v) => v.lowerPct <= v.higherPct, { path: ["higherPct"], message: "must be at least the lower percentage" });

export const priceRulesBody = z.object({
  rules: z
    .array(
      z
        .object({
          projectType: z.enum(["fixed", "hourly"]),
          budgetMinUsd: usd,
          budgetMaxUsd: usd,
          priceUsd: usd.refine((n) => n > 0, "must be greater than 0"),
        })
        .refine((r) => r.budgetMinUsd <= r.budgetMaxUsd, { path: ["budgetMaxUsd"], message: "must be at least the minimum" }),
    )
    .max(200),
});

export const currencyPriceRulesBody = z.object({
  rules: z
    .array(
      z
        .object({
          projectType: z.enum(["fixed", "hourly"]),
          currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "must be a 3-letter currency code such as INR"),
          budgetMin: z.number().min(0).max(1_000_000_000).multipleOf(0.01),
          budgetMax: z.number().min(0).max(1_000_000_000).multipleOf(0.01),
          price: z.number().positive().max(1_000_000_000).multipleOf(0.01),
        })
        .refine((r) => r.budgetMin <= r.budgetMax, { path: ["budgetMax"], message: "must be at least the minimum" }),
    )
    .max(400),
});

export const periodRulesBody = z.object({
  rules: z
    .array(
      z
        .object({
          lowerPriceUsd: usd,
          higherPriceUsd: usd,
          days: z.number().int().min(1).max(365),
        })
        .refine((r) => r.lowerPriceUsd <= r.higherPriceUsd, { path: ["higherPriceUsd"], message: "must be at least the lower price" }),
    )
    .max(200),
});
