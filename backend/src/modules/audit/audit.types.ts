export interface AuditEntry {
  actorUserId?: number | null;
  accountId?: number | null;
  /** Dotted verb, e.g. "account.connected", "token.replaced", "autobid.updated". */
  action: string;
  /** Client-safe facts only. Never tokens, passwords or full upstream responses. */
  details?: Record<string, unknown>;
}
