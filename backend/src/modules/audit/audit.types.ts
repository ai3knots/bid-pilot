export interface AuditEntry {
  actorUserId?: number | null;
  accountId?: number | null;
  /** Dotted verb, e.g. "account.connected", "token.replaced", "autobid.updated". */
  action: string;
  /** Client-safe facts only. Never tokens, passwords or full upstream responses. */
  details?: Record<string, unknown>;
}

/** One line of the Activity page. */
export interface ActivityItem {
  id: number;
  at: string;
  action: string;
  importance: "important" | "other";
  /** Which icon to show. */
  kind: string;
  message: string;
  /** Client-safe facts recorded with the action (never a secret: the audit log forbids them). */
  details: Record<string, unknown>;
}

export interface ActivityPage {
  month: string;
  items: ActivityItem[];
  nextCursor: string | null;
}
