import { z } from "zod";

const country = z
  .string()
  .trim()
  .length(2)
  .regex(/^[A-Za-z]{2}$/, "must be a 2-letter country code")
  .transform((c) => c.toUpperCase());
const countries = z
  .array(country)
  .max(300)
  .transform((list) => [...new Set(list)]);

export const filterKindParam = z.object({ kind: z.enum(["bid", "ai"]) });

/** A full replacement: every field is sent, so the stored filter always matches what the user saw. */
export const filterBody = z
  .object({
    includeCountries: countries,
    excludeCountries: countries,
    requirePaymentVerified: z.boolean(),
    requireEmailVerified: z.boolean(),
    requireDepositMade: z.boolean(),
    requireIdentityVerified: z.boolean(),
    minRating: z.number().min(0).max(10).nullable(),
    ratingWindow: z.enum(["entire_history", "last12months", "last3months"]),
    allowUnratedClients: z.boolean(),
    minFixedUsd: z.number().min(0).max(1_000_000),
    minHourlyUsd: z.number().min(0).max(100_000),
    minMatchingSkills: z.number().int().min(1).max(50),
    minMatchRatio: z.number().min(0).max(1),
  })
  .superRefine((v, ctx) => {
    const overlap = v.includeCountries.filter((c) => v.excludeCountries.includes(c));
    if (overlap.length) ctx.addIssue({ code: "custom", path: ["excludeCountries"], message: `also listed as included: ${overlap.join(", ")}` });
  });
