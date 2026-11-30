import type { accountTokens } from "./accountTokens.schema.js";
import type { accountStanding, freelancerAccounts } from "./accounts.schema.js";

export type AccountRecord = typeof freelancerAccounts.$inferSelect;
export type TokenRecord = typeof accountTokens.$inferSelect;
/** What Freelancer last reported about an account's standing (bids left, plan, limited, sanctions), and when. */
export type AccountStanding = typeof accountStanding.$inferSelect;

/** Everything about a token except the secret. Safe to return to a client. */
export interface TokenStatus {
  kind: "personal" | "oauth";
  enteredAt: string;
  expiresAt: string;
  daysLeft: number;
  expired: boolean;
  /** True within 5 days of expiry (PRD FR-162). */
  expiringSoon: boolean;
}

export interface AccountView {
  id: number;
  label: string;
  freelancerUserId: number;
  status: AccountRecord["status"];
  executionMode: AccountRecord["executionMode"];
  bidAllowancePerMonth: number | null;
  allowanceResetDay: number;
  pausedReason: string | null;
  showExcludedSkillsInSearch: boolean;
  /** Whether autobidding is switched on right now (read from the autobid settings, so the account switcher needs no second call). */
  autobidEnabled: boolean;
  token: TokenStatus | null;
  createdAt: string;
}

/** An account as an administrator sees it: who owns it, and the same state as the owner sees. Never a token. */
export interface AdminAccountView extends AccountView {
  ownerUserId: number;
  ownerEmail: string;
}

/** Why an account is paused when its owner is disabled. Resuming the owner resumes only accounts paused for exactly this. */
export const OWNER_DISABLED_REASON = "The owner's sign-in is disabled";

export interface ProfileSkill {
  id: number;
  name: string;
}

/** Implemented by the skills module and injected by the container, so accounts never imports skills. */
export interface ProfileSkillsSink {
  applyProfileSkills(accountId: number, skills: readonly ProfileSkill[]): Promise<unknown>;
}

export const EXPIRY_WARNING_DAYS = 5;
