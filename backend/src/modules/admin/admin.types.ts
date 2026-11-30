import type { AdminUser } from "../users/index.js";

/** What an administrator sees of a user: the user, and how many Freelancer accounts they own. */
export interface AdminUserRow extends AdminUser {
  accountCount: number;
}

/** Ends everything a person has open: their sessions and their live event streams. Bound in the container. */
export interface UserSessions {
  endAll(userId: number): Promise<void>;
}

/** How the shared poller is doing, as recorded by its last poll. */
export interface PollerStatus {
  /** Whose token made the last poll's calls. Null when no poll has called Freelancer yet. */
  source: "system" | "account" | null;
  lastPollAt: string | null;
  lastOutcome: "ok" | "idle" | "throttled" | "error" | null;
  lastErrorCode: string | null;
  /** The last poll that used the system token was refused by Freelancer (401 or 403): the token is wrong or expired. */
  rejected: boolean;
  /** When the system token expires, when the operator has said when it was generated. */
  systemToken: SystemTokenStatus;
}

/** The system token's lifetime. All null while nobody has said when the token was generated. */
export interface SystemTokenStatus {
  generatedAt: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  expired: boolean;
  /** True within 5 days of expiry. */
  expiringSoon: boolean;
}

/** Reads the poller's status. Implemented in the container from the ingest module's poll history. */
export type PollerStatusSource = () => Promise<PollerStatus>;
