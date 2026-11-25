import { bigint, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import { users } from "../users/users.schema.js";

/** Append-only record of automation actions: mode changes, kill-switch use, token events, pauses. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    /** Null for system actions. */
    actorUserId: bigint("actor_user_id", { mode: "number" }).references(() => users.id, { onDelete: "set null" }),
    accountId: bigint("account_id", { mode: "number" }).references(() => freelancerAccounts.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    /** Client-safe facts only. Never tokens, passwords or full upstream responses. */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_log_account_created_idx").on(t.accountId, t.createdAt.desc()),
    // Events that belong to a person rather than an account (login, logout) are found by who did them.
    index("audit_log_actor_created_idx").on(t.actorUserId, t.createdAt.desc()),
  ],
);
