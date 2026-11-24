import type { bids } from "./bids.schema.js";

export type BidRecord = typeof bids.$inferSelect;
export type BidSource = BidRecord["source"];
export type BidStatus = BidRecord["status"];

export interface NewBid {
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

export type PlanFailure = "EXCLUDED_SKILL" | "NO_MATCHING_SKILL" | "NO_MATCHING_TEMPLATE" | "BUDGET_UNUSABLE" | "QUALITY_FAILED";

export interface BidPlan {
  ok: true;
  amount: number;
  amountUsd: number;
  periodDays: number;
  text: string;
  kind: "basic";
  skill: { id: number; name: string };
  templateIds: number[];
  priceSource: "fixed_rule" | "formula";
  periodSource: "rule" | "default";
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
