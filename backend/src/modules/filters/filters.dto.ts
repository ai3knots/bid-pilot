import { z } from "zod";
import { INHERIT_FIELDS, type FilterSettings } from "./filters.types.js";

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

const language = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, "must be a language code such as en or es");
const languages = z
  .array(language)
  .max(100)
  .transform((list) => [...new Set(list)]);

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "must be a 3-letter currency code such as USD");
const currencies = z
  .array(currency)
  .max(100)
  .transform((list) => [...new Set(list)]);

const keywordRule = z.object({
  keyword: z.string().trim().min(2).max(80),
  scope: z.enum(["both", "title", "description"]).default("both"),
});
/** The same keyword in the same scope twice is one rule, however it is capitalised. */
const keywords = z
  .array(keywordRule)
  .max(200)
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((k) => {
      const key = `${k.scope}:${k.keyword.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

const username = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(64)
  .regex(/^[a-z0-9._-]+$/i, "must look like a Freelancer username");
const usernames = z
  .array(username)
  .max(200)
  .transform((list) => [...new Set(list)]);

const inherit = z
  .array(z.enum(INHERIT_FIELDS))
  .max(INHERIT_FIELDS.length)
  .transform((list) => [...new Set(list)]);

export const filterKindParam = z.object({ kind: z.enum(["bid", "ai"]) });

const filterFields = z.object({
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
  excludeLanguages: languages,
  excludeCurrencies: currencies,
  excludedKeywords: keywords,
  blockedClientUsernames: usernames,
  minClientReviews: z.number().int().min(0).max(100_000),
  inheritFields: inherit,
});

/** Countries listed as both included and excluded. The same rule runs on a full replacement and on the result of a partial update. */
export function countryOverlap(v: Pick<FilterSettings, "includeCountries" | "excludeCountries">): string[] {
  return v.includeCountries.filter((c) => v.excludeCountries.includes(c));
}

/** A full replacement: every field is sent, so the stored filter always matches what the user saw. */
export const filterBody = filterFields
  .extend({
    excludeLanguages: languages.default([]),
    excludeCurrencies: currencies.default([]),
    excludedKeywords: keywords.default([]),
    blockedClientUsernames: usernames.default([]),
    minClientReviews: z.number().int().min(0).max(100_000).default(0),
    inheritFields: inherit.default([]),
  })
  .superRefine((v, ctx) => {
  const overlap = countryOverlap(v);
  if (overlap.length) ctx.addIssue({ code: "custom", path: ["excludeCountries"], message: `also listed as included: ${overlap.join(", ")}` });
});

/** A partial update: only the fields sent change. The include/exclude rule is checked on the merged result, in the service. */
export const filterPatch = filterFields.partial().refine((v) => Object.values(v).some((x) => x !== undefined), "at least one field is required");
