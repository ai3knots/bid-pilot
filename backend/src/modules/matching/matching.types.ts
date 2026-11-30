import type { FilterSettings } from "../filters/index.js";

/** Stable machine codes for why a project was skipped. The UI and the feed filter on these; messages are for people. */
export const REASON = {
  // stage 1: decided from the search result alone
  STATUS_NOT_ACTIVE: "STATUS_NOT_ACTIVE",
  TYPE_NOT_SUPPORTED: "TYPE_NOT_SUPPORTED",
  TOO_OLD: "TOO_OLD",
  LOCAL_JOB: "LOCAL_JOB",
  HIRE_ME: "HIRE_ME",
  KYC_REQUIRED: "KYC_REQUIRED",
  UPGRADE_BLOCKED: "UPGRADE_BLOCKED",
  NO_MATCHING_SKILL: "NO_MATCHING_SKILL",
  TOO_FEW_SKILLS: "TOO_FEW_SKILLS",
  LOW_SKILL_RATIO: "LOW_SKILL_RATIO",
  EXCLUDED_SKILL: "EXCLUDED_SKILL",
  BUDGET_UNCONVERTIBLE: "BUDGET_UNCONVERTIBLE",
  BUDGET_TOO_LOW: "BUDGET_TOO_LOW",
  LANGUAGE_EXCLUDED: "LANGUAGE_EXCLUDED",
  CURRENCY_EXCLUDED: "CURRENCY_EXCLUDED",
  KEYWORD_EXCLUDED: "KEYWORD_EXCLUDED",
  /** The wording asks for presence in person: an event to attend, work on location or at the client's premises, travel or relocation. */
  ON_SITE_REQUIRED: "ON_SITE_REQUIRED",
  // stage 2: needs the client's details
  PREFERRED_ONLY: "PREFERRED_ONLY",
  NO_CLIENT_INFO: "NO_CLIENT_INFO",
  PAYMENT_NOT_VERIFIED: "PAYMENT_NOT_VERIFIED",
  EMAIL_NOT_VERIFIED: "EMAIL_NOT_VERIFIED",
  NO_DEPOSIT: "NO_DEPOSIT",
  IDENTITY_NOT_VERIFIED: "IDENTITY_NOT_VERIFIED",
  RATING_TOO_LOW: "RATING_TOO_LOW",
  CLIENT_UNRATED: "CLIENT_UNRATED",
  TOO_FEW_REVIEWS: "TOO_FEW_REVIEWS",
  CLIENT_BLOCKED: "CLIENT_BLOCKED",
  COUNTRY_EXCLUDED: "COUNTRY_EXCLUDED",
  COUNTRY_NOT_ALLOWED: "COUNTRY_NOT_ALLOWED",
  // decided at bid time, by the AI project match (the account's profiles)
  AI_NO_PROFILE_MATCH: "AI_NO_PROFILE_MATCH",
  // decided at bid time, by Freelancer's answer
  PROJECT_DELETED: "PROJECT_DELETED",
  /** Freelancer refused the bid for a reason that belongs to this project (closed, local job out of range, exam, NDA, ...). */
  FREELANCER_REFUSED: "FREELANCER_REFUSED",
  // housekeeping
  EXPIRED_BEFORE_DETAILS: "EXPIRED_BEFORE_DETAILS",
} as const;
export type ReasonCode = (typeof REASON)[keyof typeof REASON];

export interface Reason {
  code: ReasonCode;
  message: string;
}

/** Everything the rules need to know about one account: its skills and its "bid" filter set. */
export interface MatchProfile {
  accountId: number;
  /** Skills that are included and switched on. */
  includedSkillIds: ReadonlySet<number>;
  excludedSkillIds: ReadonlySet<number>;
  filters: FilterSettings;
}

export interface Stage1Result {
  pass: boolean;
  reasons: Reason[];
  matchedSkills: { id: number; name: string }[];
  budgetUsd: number | null;
}

export interface Stage2Result {
  pass: boolean;
  reasons: Reason[];
}

export interface EvaluationRow {
  id: number;
  accountId: number;
  projectId: number;
  decision: "pending" | "would_bid" | "skip";
  stage: number;
  reasons: Reason[];
  bidState: "none" | "scheduled" | "done" | "failed";
}
