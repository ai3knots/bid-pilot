import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";
import { projects } from "../projects/projects.schema.js";

/**
 * The decision for one project and one account. `pending` means the cheap checks passed and the client's details are
 * still to be fetched; it is durable, so a crash or a failed details call loses nothing and the next poll resumes it.
 * `bid_state` follows the project through autobidding (Phase 3, orchestrator).
 */
export const projectEvaluations = pgTable(
  "project_evaluations",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    projectId: bigint("project_id", { mode: "number" })
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    decision: text("decision", { enum: ["pending", "would_bid", "skip"] }).notNull(),
    /** 1 when decided on search data alone, 2 once the client's details were available. */
    stage: integer("stage").notNull().default(1),
    /** [{ code, message }]: every reason found, not just the first. Empty for would_bid. */
    reasons: jsonb("reasons").$type<{ code: string; message: string }[]>().notNull().default([]),
    bidState: text("bid_state", { enum: ["none", "scheduled", "done", "failed"] }).notNull().default("none"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("project_evaluations_account_project_uq").on(t.accountId, t.projectId),
    index("project_evaluations_account_created_idx").on(t.accountId, t.createdAt.desc()),
    index("project_evaluations_pending_idx").on(t.projectId).where(sql`${t.decision} = 'pending'`),
    index("project_evaluations_reconcile_idx").on(t.scheduledFor).where(sql`${t.decision} = 'would_bid' and ${t.bidState} in ('none', 'scheduled')`),
    check("project_evaluations_decision_chk", sql`${t.decision} in ('pending', 'would_bid', 'skip')`),
    check("project_evaluations_bid_state_chk", sql`${t.bidState} in ('none', 'scheduled', 'done', 'failed')`),
    check("project_evaluations_stage_chk", sql`${t.stage} in (1, 2)`),
  ],
);
