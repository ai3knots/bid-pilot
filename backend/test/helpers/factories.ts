import type { FilterSettings } from "../../src/modules/filters/index.js";
import type { MatchProfile } from "../../src/modules/matching/index.js";
import type { ClientFacts, ProjectFacts } from "../../src/modules/projects/index.js";

export const NOW = new Date("2026-11-24T12:00:00.000Z");

export const defaultFilters = (over: Partial<FilterSettings> = {}): FilterSettings => ({
  includeCountries: [],
  excludeCountries: [],
  requirePaymentVerified: true,
  requireEmailVerified: false,
  requireDepositMade: false,
  requireIdentityVerified: false,
  minRating: null,
  ratingWindow: "entire_history",
  allowUnratedClients: true,
  minFixedUsd: 30,
  minHourlyUsd: 10,
  minMatchingSkills: 1,
  minMatchRatio: 0,
  excludeLanguages: [],
  excludeCurrencies: [],
  excludedKeywords: [],
  blockedClientUsernames: [],
  minClientReviews: 0,
  inheritFields: [],
  ...over,
});

export const profile = (over: { included?: number[]; excluded?: number[]; filters?: Partial<FilterSettings>; accountId?: number } = {}): MatchProfile => ({
  accountId: over.accountId ?? 1,
  includedSkillIds: new Set(over.included ?? [3, 9, 14]),
  excludedSkillIds: new Set(over.excluded ?? []),
  filters: defaultFilters(over.filters),
});

/** A project that passes stage 1 for `profile()`. Override what a test is about. */
export const project = (over: Partial<ProjectFacts> = {}): ProjectFacts => ({
  id: 1,
  freelancerProjectId: 40_000_001,
  postedAt: new Date(NOW.getTime() - 60_000),
  firstSeenAt: NOW,
  title: "Build an online store",
  description: "We need a shop with payments.",
  type: "fixed",
  status: "active",
  currencyCode: "USD",
  exchangeRate: 1,
  budgetMin: 250,
  budgetMax: 750,
  skills: [
    { id: 3, name: "PHP" },
    { id: 9, name: "MySQL" },
    { id: 77, name: "Shopify" },
  ],
  bidCount: 2,
  bidAvg: null,
  isLocal: false,
  isHireMe: false,
  sellerKycRequired: false,
  seoUrl: "category/slug",
  language: "en",
  upgrades: {},
  stale: false,
  detectionLagSeconds: null,
  ...over,
});

export const client = (over: Partial<ClientFacts> = {}): ClientFacts => ({
  countryCode: "US",
  countryName: "United States",
  city: "Austin",
  username: "sampleclient",
  paymentVerified: true,
  emailVerified: true,
  depositMade: true,
  identityVerified: false,
  rating: { entireHistory: 4.8, last12months: 4.6, last3months: null },
  reviewCount: { entireHistory: 12, last12months: 4, last3months: null },
  upgrades: {},
  ...over,
});
