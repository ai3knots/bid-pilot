import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { timestamps } from "../../infra/db/columns.js";
import { freelancerAccounts } from "../accounts/accounts.schema.js";

/**
 * The skills an account bids on or avoids. `source` is "profile" for skills synced from the Freelancer profile and
 * "manual" for skills the user added (excluded skills are always manual). `enabled` is the on/off toggle of PRD
 * FR-010. `priority` is the drag-and-drop order of FR-017; null means unprioritised (random pick).
 */
export const accountSkills = pgTable(
  "account_skills",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    accountId: bigint("account_id", { mode: "number" })
      .notNull()
      .references(() => freelancerAccounts.id, { onDelete: "cascade" }),
    /** Freelancer's skill (job) id. */
    skillId: bigint("skill_id", { mode: "number" }).notNull(),
    name: text("name").notNull(),
    state: text("state", { enum: ["included", "excluded"] }).notNull().default("included"),
    source: text("source", { enum: ["profile", "manual"] }).notNull().default("profile"),
    enabled: boolean("enabled").notNull().default(true),
    priority: integer("priority"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("account_skills_account_skill_uq").on(t.accountId, t.skillId),
    index("account_skills_account_state_idx").on(t.accountId, t.state),
    check("account_skills_state_chk", sql`${t.state} in ('included', 'excluded')`),
    check("account_skills_source_chk", sql`${t.source} in ('profile', 'manual')`),
    check("account_skills_priority_chk", sql`${t.priority} is null or ${t.priority} >= 1`),
  ],
);
