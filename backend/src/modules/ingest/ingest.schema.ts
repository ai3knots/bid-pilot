import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/** One row per poll attempt, so detection health (latency, throttling, failures) can be measured and charted. */
export const pollRuns = pgTable(
  "poll_runs",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    /** ok: polled; idle: nothing to watch for; throttled: our own rate budget was used up; error: the call failed. */
    outcome: text("outcome", { enum: ["ok", "idle", "throttled", "error"] }).notNull(),
    /** The account whose token made the calls. */
    accountId: bigint("account_id", { mode: "number" }).references(() => freelancerAccounts.id, { onDelete: "set null" }),
    /** Whose token made the calls: the system's own (INGEST_FLN_TOKEN) or a connected account's. Null when nothing was called. */
    tokenSource: text("token_source", { enum: ["system", "account"] }),
    returned: integer("returned").notNull().default(0),
    newProjects: integer("new_projects").notNull().default(0),
    staleProjects: integer("stale_projects").notNull().default(0),
    malformed: integer("malformed").notNull().default(0),
    evaluations: integer("evaluations").notNull().default(0),
    wouldBid: integer("would_bid").notNull().default(0),
    /** Evaluations still waiting for client details after this poll. */
    pending: integer("pending").notNull().default(0),
    /** Freelancer's remaining calls in its current 60-second window, as reported by the last response. */
    rateRemaining: integer("rate_remaining"),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull().default(0),
  },
  (t) => [
    index("poll_runs_started_idx").on(t.startedAt.desc()),
    check("poll_runs_outcome_chk", sql`${t.outcome} in ('ok', 'idle', 'throttled', 'error')`),
  ],
);
