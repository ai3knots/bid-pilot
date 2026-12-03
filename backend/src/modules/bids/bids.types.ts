import { sanitizeText } from "../../shared/domain/sanitize.js";
import type { ProfileLink } from "../profiles/index.js";
import type { ClientFacts, ProjectFacts } from "../projects/index.js";
import type { bids } from "./bids.schema.js";
import type { DateRange } from "../../infra/db/dateRange.js";
import type { BidState } from "./bids.state.js";

export type { BidFilter, BidMode, BidState } from "./bids.state.js";

export type BidRecord = typeof bids.$inferSelect;
export type BidSource = BidRecord["source"];
export type BidStatus = BidRecord["status"];

export type { DateRange } from "../../infra/db/dateRange.js";

/** The project and client as they were when we bid, kept on the bid because the project row is purged after a few days. */
export interface BidSnapshot {
  projectType: string | null;
  projectSummary: string | null;
  projectSkills: { id: number; name: string }[] | null;
  /** Path after /projects/ on freelancer.com at bid time. */
  projectSeoUrl: string | null;
  clientCountry: string | null;
  clientCity: string | null;
  clientRating: number | null;
  clientReviewCount: number | null;
}

export const snapshotOf = (project: ProjectFacts, client: ClientFacts | null): BidSnapshot => ({
  projectType: project.type,
  projectSummary: sanitizeText(project.description, 240) || null,
  projectSkills: project.skills,
  projectSeoUrl: project.seoUrl,
  clientCountry: client?.countryCode ?? null,
  clientCity: client?.city ?? null,
  clientRating: client?.rating.entireHistory ?? null,
  clientReviewCount: client?.reviewCount.entireHistory ?? null,
});

/** How a bid's amount was set: a step of the price order (see the pricing module), or typed by the person. */
export type BidPriceSource = NonNullable<BidRecord["priceSource"]>;

/** How the bid came to be priced and written; kept on the bid so the history can say why it is what it is. */
export interface BidBasis {
  priceSource?: BidPriceSource | null | undefined;
  /** The skill the proposal was written around. */
  skill?: { id: number; name: string } | null | undefined;
  /** The code for why an AI proposal fell back to a template, when it did. */
  aiFallback?: string | null | undefined;
}

export interface NewBid extends BidSnapshot, BidBasis {
  /** True when the bid is sent as a sealed bid (the account's setting at the moment of bidding), or when an imported bid is sealed on Freelancer. */
  sealed?: boolean | undefined;
  /** The profile the bid is linked to, when a sub-profile covers one of the project's skills. */
  profile?: ProfileLink | null | undefined;
  accountId: number;
  projectId: number | null;
  freelancerProjectId: number;
  projectTitle: string;
  projectPostedAt: Date;
  currencyCode: string;
  budgetMin: number | null;
  budgetMax: number | null;
  avgBidAtBid: number | null;
  bidCountAtBid: number | null;
  source: BidSource;
  kind: "ai" | "basic";
  amount: number;
  periodDays: number;
  description: string;
  templateIds: number[];
  /** For an AI bid: which AI template and model produced the text, and what it cost. */
  ai?: AiUsage | undefined;
}

/** Who signs an NDA for the account: their legal name and contact details, kept to fill the form in next time. */
export interface NdaSigner {
  fullName: string;
  address: string;
  city: string;
  state: string;
  phone: string;
  country: string;
}

/** What the person told about the NDA of a bid: signed now, signed before, or only recorded because bids are simulated. */
export type NdaResult = "signed" | "already_signed" | "simulated";

/** What an account has chosen for all its bids. */
export interface BidSettings {
  /** Send every bid as a sealed bid. The person's own statement that they have free sealed bids: BidPilot cannot check. */
  sealedBids: boolean;
  /** Bid with AI proposals only: when the AI cannot write one (no provider, no AI template for the skill, the AI filters, a provider error, the quality check) the bid is not made, instead of falling back to a template. */
  aiOnly: boolean;
}

/** A change to the settings: only what is given changes. */
export interface BidSettingsPatch {
  sealedBids?: boolean | undefined;
  aiOnly?: boolean | undefined;
}

export interface AiUsage {
  templateId: number;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  /** How many drafts the model wrote: more than one when the quality guard rejected the first. Tokens are the sum of all drafts. */
  drafts?: number;
}

/** How a bid is described to people (PRD FR-152): bids BidPilot made versus bids placed directly on Freelancer. */
export const sourceLabel = (s: BidSource): "Using BidPilot" | "Custom Bid" => (s === "external" ? "Custom Bid" : "Using BidPilot");

export interface BidView {
  id: number;
  freelancerProjectId: number;
  title: string;
  postedAt: string;
  source: BidSource;
  label: "Using BidPilot" | "Custom Bid";
  kind: "ai" | "basic";
  amount: number;
  currency: string;
  periodDays: number;
  status: BidStatus;
  freelancerBidId: number | null;
  errorCode: string | null;
  createdAt: string;
  placedAt: string | null;
  /** Seconds from the project being posted to our bid being made (PRD FR-150). */
  secondsAfterPosting: number | null;
  budget: { min: number | null; max: number | null };
  avgBidAtBid: number | null;
  bidCountAtBid: number | null;
  /** The project as it was when we bid; all null for bids made before these were captured. */
  projectType: string | null;
  summary: string | null;
  skills: { id: number; name: string }[] | null;
  /** Path after /projects/; null for older rows or imports without it. */
  seoUrl: string | null;
  /** freelancer.com project link built from `seoUrl`, or null when we have none. */
  link: string | null;
  /**
   * How to read `periodDays`: Freelancer's bid `period` is days for fixed projects and hours/week for hourly ones.
   * Kept as `periodDays` in storage for compatibility; the unit is this field.
   */
  periodUnit: "days" | "hr_week";
  client: { country: string | null; city: string | null; rating: number | null; reviewCount: number | null } | null;
  /** A sealed bid (the amount is hidden from other bidders). Only known for bids read back from Freelancer. */
  sealed: boolean;
  /** The model that wrote the proposal, for an AI bid. */
  aiModel: string | null;
  /** The Freelancer profile the bid was linked to, or null. */
  profile: { freelancerProfileId: number; name: string } | null;
  /** When BidPilot found that this placed bid no longer exists on Freelancer (its project was deleted); null while it does. */
  vanishedAt: string | null;
  /** When BidPilot found that this placed bid was retracted by the bidder; null while it stands. */
  withdrawnAt: string | null;
  /** What the bid is now: `status` refined by `vanishedAt` and `withdrawnAt`. */
  state: BidState;
  /** In plain words, why a failed bid did not go out; null when it did, or when the code is not one BidPilot knows. */
  reason: string | null;
  /** How the amount was set. Null for bids made before this was kept, and for bids placed on Freelancer directly. */
  priceSource: BidPriceSource | null;
  /** The skill the proposal was written around; null when unknown or the text was written by hand. */
  skill: { id: number; name: string } | null;
  /** Why an AI proposal became a template one (a code), or null. */
  aiFallback: string | null;
}

/** One try at sending a bid, with what Freelancer said in plain words. */
export interface BidAttemptView {
  attemptNo: number;
  startedAt: string;
  durationMs: number;
  httpStatus: number | null;
  errorCode: string | null;
  /** The plain-words meaning of `errorCode`, or null (success, or a code BidPilot does not know). */
  message: string | null;
  retryable: boolean;
  outcome: string;
}

/** One bid in full: the proposal text and every try at sending it. */
export interface BidDetail extends BidView {
  text: string;
  templateIds: number[];
  ai: { templateId: number | null; model: string | null; inputTokens: number | null; outputTokens: number | null } | null;
  attempts: BidAttemptView[];
}

/** The counts above the history. `total` and the states ignore the state filter, so they work as tabs; everything else follows the other filters. */
export interface BidSummary {
  total: number;
  /** Rows per state. */
  states: Record<BidState, number>;
  /** Of the bids that were sent (placed, simulated, withdrawn or vanished): how many were sealed, written by AI, or made by hand on Freelancer. */
  sent: { count: number; sealed: number; ai: number; template: number; external: number };
  /** The average amount of the sent bids per currency, most bids first. Never mixed across currencies. */
  averages: { currency: string; count: number; average: number }[];
}

export interface BidStats {
  range: DateRange;
  daily: { date: string; count: number; ai: number; basic: number; external: number }[];
  totals: { count: number; ai: number; basic: number; external: number; placed: number; simulated: number };
  tokens: { input: number; output: number };
  byModel: { model: string; count: number; inputTokens: number; outputTokens: number }[];
}

/** Announces what happened to a bid, so the user's open pages can show it at once. Implemented by notifications. */
export interface BidResultEvent {
  bidId: number;
  freelancerProjectId: number;
  title: string;
  status: "placed" | "simulated" | "failed";
  source: BidSource;
  amount: number;
  currency: string;
}

export interface BidEvents {
  bidResult(accountId: number, event: BidResultEvent): Promise<void>;
}

export type PlanFailure = "EXCLUDED_SKILL" | "NO_MATCHING_SKILL" | "NO_MATCHING_TEMPLATE" | "BUDGET_UNUSABLE" | "QUALITY_FAILED" | "AI_UNAVAILABLE" | "NO_AI_TEMPLATE";

export interface BidPlan {
  ok: true;
  amount: number;
  amountUsd: number;
  periodDays: number;
  text: string;
  kind: "ai" | "basic";
  skill: { id: number; name: string };
  templateIds: number[];
  /** Present for an AI proposal. */
  ai?: AiUsage;
  /** Present when AI was tried and the bid fell back to templates (PRD FR-060): why, in words and as a code. */
  fallback?: { reason: string; detail: string };
  /** Which step of the price order decided it: a skill's price, its category's price, an account-wide fixed price (own currency, then USD), or the formula. */
  priceSource: "skill_rule" | "skill_set_rule" | "category_rule" | "currency_rule" | "fixed_rule" | "formula";
  periodSource: "rule" | "default" | "freelancer";
  clamped: boolean;
  allowedRange: { minimum: number; maximum: number };
  suggestedByFreelancer: { amount: number | null; periodDays: number | null };
  quality: { ok: boolean; issues: { code: string; message: string }[] };
}

export interface BidPlanRefusal {
  ok: false;
  reason: PlanFailure;
  detail: string;
  /** Present when the proposal was built but failed the quality guard, so the user can see why. */
  issues?: { code: string; message: string }[];
}
