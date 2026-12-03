export interface User {
  id: number;
  email: string;
  role: "admin" | "operator";
  twoFactorEnabled?: boolean;
  /** An administrator chose this person's password: it must be replaced before anything else works. */
  mustChangePassword?: boolean;
}

/** A person as the administrator's Users page sees them. */
export interface AdminUser {
  id: number;
  email: string;
  role: "admin" | "operator";
  disabled: boolean;
  twoFactorEnabled: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  accountCount: number;
}

/** Any person's Freelancer account, for the administrator's overview. The token itself is never included. */
export interface AdminAccount extends Account {
  ownerUserId: number;
  ownerEmail: string;
}

/** How the shared poller is doing (GET /admin/poller). */
export interface PollerStatus {
  source: "system" | "account" | null;
  lastPollAt: string | null;
  lastOutcome: "ok" | "idle" | "throttled" | "error" | null;
  lastErrorCode: string | null;
  rejected: boolean;
  /** When the system token expires; all null until the operator says when it was generated. */
  systemToken: { generatedAt: string | null; expiresAt: string | null; daysLeft: number | null; expired: boolean; expiringSoon: boolean };
}

export interface Account {
  id: number;
  label: string;
  status: string;
  executionMode: string;
  freelancerUserId?: number | null;
  pausedReason?: string | null;
  showExcludedSkillsInSearch?: boolean;
  autobidEnabled?: boolean;
  token?: { expiresAt?: string | null; daysLeft?: number; expired?: boolean; expiringSoon?: boolean } | null;
}

/** Who signs a project's NDA for the account (GET /bids/nda-signer, and `nda` on POST /projects/:id/bids). */
export interface NdaSigner {
  fullName: string;
  address: string;
  city: string;
  state: string;
  phone: string;
  country: string;
}

export type NdaResult = "signed" | "already_signed" | "simulated";

export interface FeedListing {
  featured: boolean;
  sealed: boolean;
  nda: boolean;
  urgent: boolean;
  recruiter: boolean;
  ip: boolean;
  preferredOnly: boolean;
}

export interface FeedClient {
  country: string | null;
  countryName?: string | null;
  city: string | null;
  paymentVerified?: boolean;
  emailVerified?: boolean;
  depositMade?: boolean;
  identityVerified?: boolean;
  rating: { entireHistory: number | null; last12months: number | null; last3months: number | null } | null;
  reviewCount?: { entireHistory: number | null; last12months: number | null; last3months: number | null } | null;
}

export interface FeedProject {
  id: number;
  freelancerProjectId: number;
  title: string;
  description: string;
  type: string;
  projectType: string;
  postedAt: string;
  currency: string;
  budget: { min: number | null; max: number | null };
  skills: { id: number; name: string }[];
  bidCount: number;
  bidAvg: number | null;
  seoUrl: string | null;
  link: string | null;
  language: string | null;
  listing: FeedListing;
  sealed: boolean;
  client: FeedClient | null;
  decision: string | null;
  stage: number | null;
  reasons: { code: string; message: string }[];
  bidState: string | null;
  myBid: { id: number; bidId?: number; status: string; source: string } | null;
  suggested: { amount: number; periodDays: number; currency: string } | null;
  aiEligible: boolean | null;
}

export interface BidRow {
  id: number;
  freelancerProjectId: number;
  title: string;
  postedAt: string;
  source: string;
  label: string;
  kind: "ai" | "basic" | string;
  amount: number;
  currency: string;
  periodDays: number;
  status: string;
  freelancerBidId: number | null;
  errorCode: string | null;
  createdAt: string;
  placedAt: string | null;
  /** Seconds from project post to bid (null if unknown). */
  secondsAfterPosting: number | null;
  budget: { min: number | null; max: number | null };
  avgBidAtBid: number | null;
  bidCountAtBid: number | null;
  projectType: string | null;
  summary: string | null;
  skills: { id: number; name: string }[] | null;
  seoUrl: string | null;
  link: string | null;
  /** Freelancer bid period unit: days (fixed) or hours/week (hourly). */
  periodUnit: "days" | "hr_week";
  client: { country: string | null; city: string | null; rating: number | null; reviewCount: number | null } | null;
  sealed: boolean;
  aiModel: string | null;
  /** The Freelancer profile the bid was linked to (by skill), or null. */
  profile: { freelancerProfileId: number; name: string } | null;
  /** When BidPilot found this placed bid gone from Freelancer (its project was deleted); null while it still exists. */
  vanishedAt: string | null;
  /** When BidPilot found the bidder retracted this placed bid; null while it stands. */
  withdrawnAt: string | null;
  /** What the bid is now: the status, refined by `vanishedAt` and `withdrawnAt`. */
  state: BidState;
  /** In plain words, why a failed bid did not go out. */
  reason: string | null;
  /** What set the amount; null for bids made before this was kept and for bids placed on Freelancer directly. */
  priceSource: BidPriceSource | null;
  /** The skill the proposal was written around. */
  skill: { id: number; name: string } | null;
  /** Why an AI proposal became a template one (a code), or null. */
  aiFallback: string | null;
}

export type BidState = "placed" | "simulated" | "failed" | "pending" | "withdrawn" | "vanished";
export type BidMode = "auto" | "manual" | "external";
export type BidPriceSource = "skill_rule" | "skill_set_rule" | "category_rule" | "currency_rule" | "fixed_rule" | "formula" | "manual";

export interface BidAttempt {
  attemptNo: number;
  startedAt: string;
  durationMs: number;
  httpStatus: number | null;
  errorCode: string | null;
  /** What Freelancer said, in plain words; null for a success. */
  message: string | null;
  retryable: boolean;
  outcome: "success" | "simulated" | "retry" | "skip" | "failed" | string;
}

/** One bid in full (`GET /bids/:id`). */
export interface BidDetail extends BidRow {
  text: string;
  templateIds: number[];
  ai: { templateId: number | null; model: string | null; inputTokens: number | null; outputTokens: number | null } | null;
  attempts: BidAttempt[];
}

/** The numbers above the history (`GET /bids/summary`); every state is counted whatever state is chosen. */
export interface BidSummary {
  total: number;
  states: Record<BidState, number>;
  sent: { count: number; sealed: number; ai: number; template: number; external: number };
  averages: { currency: string; count: number; average: number }[];
}

export interface SetupChecks {
  ready: boolean;
  includedSkills: number;
  withoutTemplate: { count: number; skills: { skillId: number; name: string }[] };
  withoutAiTemplate: { count: number; skills: { skillId: number; name: string }[] };
}

export interface AccountSkill {
  skillId: number;
  name: string;
  state: "included" | "excluded";
  source?: "profile" | "manual";
  enabled: boolean;
  priority: number | null;
}

export interface SkillSet {
  id: number;
  name: string;
  skills: { skillId: number; name: string }[];
  createdAt?: string;
  updatedAt?: string;
}

export interface TemplateCategory {
  id: number;
  name: string;
  priority: number;
  includeInEveryBid: boolean;
}

export interface BidTemplate {
  id: number;
  categoryId: number;
  content: string;
  skillIds: number[];
  createdAt?: string;
  updatedAt?: string;
}

export interface FreelancerProfile {
  id: number;
  kind: "general" | "sub";
  freelancerProfileId: number;
  name: string;
  skills: { id: number; name: string }[];
  /** What Freelancer says. */
  defaultDescription: string;
  /** What was written in BidPilot, or null. */
  customDescription: string | null;
  /** The text AI matching reads: the custom one when there is one. */
  description: string;
  customised: boolean;
  syncedAt: string;
}

export interface AiMatchStatus {
  enabled: boolean;
  /** True when switching it on has an effect: an AI provider is configured and profiles are synced. */
  active: boolean;
  inactiveReason: string | null;
}

export interface ProfilesOverview {
  aiMatch: AiMatchStatus;
  syncedAt: string | null;
  profiles: FreelancerProfile[];
}

export interface ProfilesSyncSummary {
  subProfiles: number;
  added: number;
  removed: number;
  unreadable: number;
  /** Set when the sub-profile call failed: the general profile was still synced, the sub-profiles were left as they were. */
  subProfilesError: string | null;
}

export interface AiTemplate {
  id: number;
  wordCount: number;
  content: string;
  portfolioLinks: string[];
  skillIds: number[];
  createdAt?: string;
  updatedAt?: string;
}

export interface PricingSettings {
  lowerPct: number;
  higherPct: number;
  defaultPeriodDays: number;
}

export interface PriceRule {
  projectType: "fixed" | "hourly";
  budgetMinUsd: number;
  budgetMaxUsd: number;
  priceUsd: number;
}

export interface CurrencyPriceRule {
  projectType: "fixed" | "hourly";
  currencyCode: string;
  budgetMin: number;
  budgetMax: number;
  price: number;
}

/** Settings that apply to every bid the account makes (`/bids/settings`). */
export interface BidSettings {
  /** The person says they have unlimited sealed bids, so every bid is sent sealed. */
  sealedBids: boolean;
  /** Bid with AI proposals only: when the AI cannot write one the bid is not made, and no template stands in. */
  aiOnly: boolean;
}

/**
 * A fixed price for one skill, one skill set or one Freelancer category, for a budget range in one currency (`/pricing/scoped-rules`).
 * Tried before the account-wide fixed prices and the formula: the skill's first, then its skill set's (every skill in the set), then its
 * category's. `label` is the skill, skill set or category name.
 */
export interface ScopedPriceRule {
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

/** The Freelancer categories BidPilot has loaded (`/pricing/categories`); empty, with `syncedAt` null, until they are loaded. */
export interface PriceCategories {
  syncedAt: string | null;
  categories: { id: number; name: string; skillCount: number }[];
}

export interface BudgetTier {
  key: string;
  projectType: "fixed" | "hourly";
  label: string;
  ranges: Record<string, { min: number; max: number }>;
}

export interface KillSwitchOverview {
  global: { active: boolean; reason: string | null; setAt: string | null };
  accounts: { accountId: number; active: boolean; reason: string | null; setAt: string | null }[];
}

export interface MatchedProjectNotification {
  id: number;
  freelancerProjectId: number;
  title: string;
  description: string;
  type: string;
  currency: string;
  budget: { min: number | null; max: number | null };
  skills: { id: number; name: string }[];
  postedAt: string;
  clientCountry: string | null;
  clientCountryName: string | null;
  clientCity: string | null;
  link: string | null;
  language: string | null;
}

export interface PeriodRule {
  lowerPriceUsd: number;
  higherPriceUsd: number;
  days: number;
}

export interface AutobidSettings {
  enabled: boolean;
  delaySeconds: number;
  intervalSeconds: number;
  timeLimitMinutes: number | null;
  bidsLimit: number | null;
  summary?: string;
  remainingMinutes?: number | null;
  remainingBids?: number | null;
  bidsPlaced?: number;
  stoppedReason?: string | null;
}

export interface AutobidSchedule {
  id: number;
  days: number[];
  startTime: string;
  timezone: string;
  stopAfterHours: number | null;
  stopAfterBids: number | null;
  enabled?: boolean;
}

export interface FilterSettings {
  kind?: "bid" | "ai";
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
  excludeLanguages: string[];
  excludeCurrencies: string[];
  excludedKeywords: { keyword: string; scope: "both" | "title" | "description" }[];
  blockedClientUsernames: string[];
  minClientReviews: number;
  inheritFields: string[];
}
