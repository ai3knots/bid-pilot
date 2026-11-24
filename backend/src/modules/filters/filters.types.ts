export type FilterKind = "bid" | "ai";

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
}

export interface FilterView extends FilterSettings {
  kind: FilterKind;
}
