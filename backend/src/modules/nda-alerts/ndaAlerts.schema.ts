import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";

/**
 * One email per NDA project, written before it is sent (an outbox): the unique project number is what stops a second
 * email, and a pending row survives a restart or a mail server that is down. It stands on its own, without a link to
 * `projects`, so purging a project never makes its alert go out again.
 */
export const ndaAlerts = pgTable(
  "nda_alerts",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    freelancerProjectId: bigint("freelancer_project_id", { mode: "number" }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** The mail error code of the last failed try. */
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("nda_alerts_project_uq").on(t.freelancerProjectId),
    index("nda_alerts_due_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    check("nda_alerts_status_chk", sql`${t.status} in ('pending', 'sent', 'failed')`),
  ],
);
