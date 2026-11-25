export type FilterKind = "bid" | "ai";

/** Where in a project's text an excluded keyword is looked for. */
export type KeywordScope = "both" | "title" | "description";
export interface ExcludedKeyword {
  keyword: string;
  scope: KeywordScope;
}

/**
 * The groups of settings an `ai` filter set can take from the `bid` set instead of keeping its own value ("Use account
 * settings" on the AI Bids Settings page). Each group is one or more fields; see `applyInheritance`.
 */
export const INHERIT_FIELDS = ["payment", "email", "deposit", "rating", "minFixed", "minHourly", "countries"] as const;
export type InheritField = (typeof INHERIT_FIELDS)[number];

export interface FilterSettings {
  includeCountries: string[];
  excludeCountries: string[];
  requirePaymentVerified: boolean;
  requireEmailVerified: boolean;
  requireDepositMade: boolean;
  requireIdentityVerified: boolean;
  minRating: number | null;
  ratingWindow: "entire_history" | "last12months" | "last3months";
  allowUnratedClients: boolean;
  minFixedUsd: number;
  minHourlyUsd: number;
  minMatchingSkills: number;
  minMatchRatio: number;
  /** Lower-case language codes whose projects are skipped (for example "es"). */
  excludeLanguages: string[];
  /** Upper-case currency codes whose projects are skipped (for example "INR"). */
  excludeCurrencies: string[];
  /** Projects whose title or description contain any of these are skipped. */
  excludedKeywords: ExcludedKeyword[];
  /** Freelancer usernames (lower-case) whose projects are skipped when the client's username is known. */
  blockedClientUsernames: string[];
  /** Minimum employer review count (entire history). 0 means no filter. */
  minClientReviews: number;
  /** `ai` sets only: which groups come from the `bid` set. Always empty for a `bid` set. */
  inheritFields: InheritField[];
}

/** A filter set as stored. */
export interface StoredFilter extends FilterSettings {
  kind: FilterKind;
}

/**
 * A filter set as the API shows it. `effective` is what the matching rules actually apply: the same as the stored
 * settings for a `bid` set, and for an `ai` set the stored settings with the inherited groups taken from the `bid` set.
 */
export interface FilterView extends StoredFilter {
  effective: FilterSettings;
}
